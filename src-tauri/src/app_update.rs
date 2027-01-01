//! 应用自动更新：开关打开后在后台下载新版本，装不装由用户确认。
//!
//! 下载好的安装包放在进程级缓存里，不放在前端：轻量模式会销毁主窗口，React 状态跟着没了，
//! 后台下好的包不能跟着丢。主窗口重建后用 [`status`] 取回「已下载、待安装」。
//!
//! 只缓存在内存里（十几 MB），不落盘：落盘的包下次启动要重新验签、还要处理残留，换来的只是
//! 退出后不用再下一次，不值。

use crate::sync_utils::MutexExt;
use std::collections::HashMap;
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use futures::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::{Update, Updater, UpdaterExt};

/// 待安装的版本变了就发给前端：载荷是 `Option<ReadyUpdate>`，`null` 表示缓存作废了
/// （版本被撤回），提示要收起。
pub const UPDATE_READY_EVENT: &str = "app-update-ready";

/// 安装状态变更事件：载荷为 `bool`，用于跨页面/多入口同步「正在安装更新」锁定态。
pub const UPDATE_INSTALLING_EVENT: &str = "app-update-installing";

/// 启动后第一次检查的延迟：避开启动时的接管、导入等重活。
const FIRST_CHECK_DELAY: Duration = Duration::from_secs(60);
/// OiOi-Codex 常驻托盘，一挂就是几天；只在启动时查一次，这个开关就形同虚设。
const CHECK_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);

const MIN_PORTABLE_ZIP_BYTES: u64 = 1024 * 1024;
const MAX_PORTABLE_ZIP_BYTES: u64 = 512 * 1024 * 1024;
const MAX_PORTABLE_ZIP_ENTRIES: usize = 64;
const PORTABLE_STAGING_PREFIX: &str = ".oioi-update-staging-";
const PORTABLE_BACKUP_PREFIX: &str = ".oioi-update-backup-";
const PORTABLE_PROGRESS_STEP_BYTES: u64 = 128 * 1024;

#[derive(Debug, Clone, Deserialize)]
pub struct PortableDownloadEntry {
    pub url: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Deserialize)]
struct DownloadsManifest {
    version: String,
    downloads: HashMap<String, PortableDownloadEntry>,
}

enum PendingPayload {
    Tauri {
        update: Box<Update>,
        bytes: Vec<u8>,
    },
    Portable {
        version: String,
        notes: Option<String>,
        bytes: Vec<u8>,
    },
}

impl PendingPayload {
    fn version(&self) -> &str {
        match self {
            Self::Tauri { update, .. } => &update.version,
            Self::Portable { version, .. } => version,
        }
    }

    fn notes(&self) -> Option<String> {
        match self {
            Self::Tauri { update, .. } => update.body.clone(),
            Self::Portable { notes, .. } => notes.clone(),
        }
    }
}

static PENDING: Mutex<Option<PendingPayload>> = Mutex::new(None);
static DOWNLOADING: AtomicBool = AtomicBool::new(false);
/// 弹窗、关于页、托盘三个入口共用：同一时间只能有一次安装（安装会替换应用、做退出清理）。
static INSTALLING: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReadyUpdate {
    pub version: String,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoUpdateStatus {
    /// 这台机器能不能自动安装（Linux 非 AppImage 不行；Windows 便携版支持 R2 校验自更新）。
    pub supported: bool,
    /// 自动下载开关（设备级）。前端查到新版本时据此立刻触发下载，不用等后台循环。
    pub enabled: bool,
    pub downloading: bool,
    /// 当前是否正在执行下载并安装流程（弹窗、更新页、托盘共用全局锁）。
    pub installing: bool,
    /// 已下载、待安装的版本。开关关着时不报（关掉即视为不要了）。
    pub ready: Option<ReadyUpdate>,
    /// 有应用在用路由服务：重启会切断进行中的请求，安装提示里要写明。
    pub routing_in_use: bool,
}

/// 便携版：可执行文件旁边有 `portable.ini`。
pub fn is_portable() -> bool {
    std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|dir| dir.join("portable.ini").is_file()))
        .unwrap_or(false)
}

/// Windows 便携版支持通过 R2 校验 zip 包并在退出后原子替换重启。
pub fn is_windows_portable() -> bool {
    cfg!(target_os = "windows") && is_portable()
}

/// Tauri updater 在 Linux 上只会替换 AppImage；deb / rpm 装的版本由系统包管理器管。
#[cfg(target_os = "linux")]
fn platform_supports_self_install() -> bool {
    std::env::var_os("APPIMAGE").is_some()
}

#[cfg(not(target_os = "linux"))]
fn platform_supports_self_install() -> bool {
    true
}

pub fn auto_install_supported() -> bool {
    (is_windows_portable() || !is_portable()) && platform_supports_self_install()
}

fn enabled() -> bool {
    crate::settings::get_settings().auto_update_enabled
}

fn pending_guard() -> std::sync::MutexGuard<'static, Option<PendingPayload>> {
    PENDING.lock_recover()
}

/// 已下载、待安装的版本；开关关着时视为没有。
pub fn ready() -> Option<ReadyUpdate> {
    if !enabled() {
        return None;
    }
    pending_guard().as_ref().map(|pending| ReadyUpdate {
        version: pending.version().to_string(),
        notes: pending.notes(),
    })
}

pub fn status(routing_in_use: bool) -> AutoUpdateStatus {
    AutoUpdateStatus {
        supported: auto_install_supported(),
        enabled: enabled(),
        downloading: DOWNLOADING.load(Ordering::SeqCst),
        installing: is_installing(),
        ready: ready(),
        routing_in_use,
    }
}

/// 缓存里这个版本的 Tauri 更新包（复制一份）。不从缓存取走：安装失败时还能再装，离线也能重试；
/// 安装成功进程就退出了，缓存不用清。
pub fn pending_bytes_for(version: &str) -> Option<Vec<u8>> {
    pending_guard().as_ref().and_then(|pending| match pending {
        PendingPayload::Tauri { update, bytes } if update.version == version => Some(bytes.clone()),
        _ => None,
    })
}

/// 缓存里这个版本的 Windows 便携版 zip（复制一份）。
pub fn pending_portable_bytes_for(version: &str) -> Option<Vec<u8>> {
    pending_guard().as_ref().and_then(|pending| match pending {
        PendingPayload::Portable {
            version: cached,
            bytes,
            ..
        } if cached == version => Some(bytes.clone()),
        _ => None,
    })
}

/// 离线时的退路：检查不了更新，就装已经下好的 Tauri 安装包（同样只复制、不取走）。
pub fn any_pending() -> Option<(Update, Vec<u8>)> {
    pending_guard().as_ref().and_then(|pending| match pending {
        PendingPayload::Tauri { update, bytes } => Some((update.as_ref().clone(), bytes.clone())),
        PendingPayload::Portable { .. } => None,
    })
}

/// 离线时的退路：检查不了更新，就装已经下好的 Windows 便携版 zip。
pub fn any_pending_portable() -> Option<(String, Option<String>, Vec<u8>)> {
    pending_guard().as_ref().and_then(|pending| match pending {
        PendingPayload::Portable {
            version,
            notes,
            bytes,
        } => Some((version.clone(), notes.clone(), bytes.clone())),
        PendingPayload::Tauri { .. } => None,
    })
}

/// 缓存作废（服务器上已经没有这个版本了）：清掉，并让前端提示和托盘入口一起收起。
pub fn discard_pending(app: &AppHandle) {
    if pending_guard().take().is_some() {
        log::info!("已下载的应用更新不再可用，已丢弃");
        let _ = app.emit(UPDATE_READY_EVENT, None::<ReadyUpdate>);
        crate::tray::refresh_tray_menu(app);
    }
}

/// 安装期间持有；安装失败返回时随 drop 释放，成功时进程直接退出 / 重启。
pub struct InstallGuard {
    app: Option<AppHandle>,
    keep_locked_on_exit: bool,
}

impl InstallGuard {
    /// 安装成功且进程即将重启/退出时调用：不释放 INSTALLING 锁，也不广播 false，
    /// 避免 Windows 退出前的瞬间前端按钮闪回可点击。
    pub fn mark_restarting(&mut self) {
        self.keep_locked_on_exit = true;
    }
}

impl Drop for InstallGuard {
    fn drop(&mut self) {
        if self.keep_locked_on_exit {
            return;
        }
        INSTALLING.store(false, Ordering::SeqCst);
        if let Some(app) = &self.app {
            let _ = app.emit(UPDATE_INSTALLING_EVENT, false);
        }
    }
}

pub fn is_installing() -> bool {
    INSTALLING.load(Ordering::SeqCst)
}

fn begin_install_inner(app: Option<AppHandle>) -> Option<InstallGuard> {
    // 不能写 `then_some(InstallGuard)`：守卫会先构造出来，拿不到安装权时随即 drop，
    // 反而把别人持有的锁清掉。
    if INSTALLING.swap(true, Ordering::SeqCst) {
        None
    } else {
        if let Some(app_handle) = &app {
            let _ = app_handle.emit(UPDATE_INSTALLING_EVENT, true);
        }
        Some(InstallGuard {
            app,
            keep_locked_on_exit: false,
        })
    }
}

/// 拿到安装权并广播状态变更给前端；已经有一次安装在跑就返回 `None`。
pub fn begin_install_with_notify(app: AppHandle) -> Option<InstallGuard> {
    begin_install_inner(Some(app))
}

#[cfg(test)]
fn begin_install() -> Option<InstallGuard> {
    begin_install_inner(None)
}

pub fn build_updater(app: &AppHandle) -> Result<Updater, String> {
    let builder = app.updater_builder();
    // Windows 上 updater 以 `msiexec /passive /promptrestart` 安装 MSI。passive 没有模态框、
    // 未指定重启选项时，安装目录里有文件被占用，Windows Installer 会不经确认直接重启系统
    // （#8534）。`/promptrestart` 只对应 REBOOTPROMPT，挡不住这一点，因此显式追加
    // REBOOT=ReallySuppress（即 `/norestart`）。旧版本的 updater 不带这个参数，
    // 由 MSI 模板自身的 REBOOT 属性兜底。
    #[cfg(target_os = "windows")]
    let builder = builder.installer_arg("REBOOT=ReallySuppress");
    builder
        .build()
        .map_err(|e| format!("初始化更新器失败: {e}"))
}

struct DownloadingFlag;

impl Drop for DownloadingFlag {
    fn drop(&mut self) {
        DOWNLOADING.store(false, Ordering::SeqCst);
    }
}

fn downloads_manifest_urls(version: &str, r2_base: &str, slug: &str) -> [String; 2] {
    let ver = version.trim().trim_start_matches('v');
    let base = r2_base.trim_end_matches('/');
    [
        format!("{base}/releases/{slug}/v{ver}/downloads.json"),
        format!("{base}/releases/{slug}/downloads.json"),
    ]
}

fn parse_portable_download_entry(
    json_text: &str,
    expected_version: &str,
    arm64: bool,
    allowed_r2_base: &str,
) -> Result<PortableDownloadEntry, String> {
    let manifest: DownloadsManifest =
        serde_json::from_str(json_text).map_err(|e| format!("解析下载清单失败: {e}"))?;
    let expected = expected_version.trim().trim_start_matches('v');
    let actual = manifest.version.trim().trim_start_matches('v');
    if actual != expected {
        return Err(format!(
            "下载清单版本不匹配: 期望 {expected}，实际 {actual}"
        ));
    }

    let key = if arm64 {
        "win_arm64_portable"
    } else {
        "win_x64_portable"
    };
    let entry = manifest
        .downloads
        .get(key)
        .cloned()
        .ok_or_else(|| format!("下载清单缺少条目: {key}"))?;

    let allowed_parsed =
        url::Url::parse(allowed_r2_base).map_err(|e| format!("无效的 R2 基础地址: {e}"))?;
    let allowed_host = allowed_parsed
        .host_str()
        .ok_or_else(|| "R2 基础地址缺少主机名".to_string())?;
    let parsed = url::Url::parse(&entry.url).map_err(|e| format!("无效的便携版下载地址: {e}"))?;
    if parsed.scheme() != "https" || parsed.host_str() != Some(allowed_host) {
        return Err("便携版下载地址不在受信任的 HTTPS 域名白名单内".to_string());
    }

    if entry.sha256.len() != 64 || !entry.sha256.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("下载清单中的 SHA-256 格式无效".to_string());
    }
    if !(MIN_PORTABLE_ZIP_BYTES..=MAX_PORTABLE_ZIP_BYTES).contains(&entry.size) {
        return Err(format!("下载清单中的包大小异常: {} 字节", entry.size));
    }

    Ok(entry)
}

fn hex_lower(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn verify_portable_zip_bytes(
    bytes: &[u8],
    expected_size: u64,
    expected_sha256: &str,
) -> Result<(), String> {
    if bytes.len() as u64 != expected_size {
        return Err(format!(
            "便携版压缩包大小校验失败: 期望 {expected_size} 字节，实际 {} 字节",
            bytes.len()
        ));
    }
    let digest = Sha256::digest(bytes);
    let actual_hex = hex_lower(&digest);
    let expected_hex = expected_sha256.trim().to_ascii_lowercase();
    if actual_hex.len() != expected_hex.len()
        || !bool::from(actual_hex.as_bytes().ct_eq(expected_hex.as_bytes()))
    {
        return Err("便携版压缩包 SHA-256 校验失败，已中止更新".to_string());
    }
    Ok(())
}

pub async fn fetch_portable_download_entry(version: &str) -> Result<PortableDownloadEntry, String> {
    let client = crate::proxy::http_client::https_only()?;
    let urls = downloads_manifest_urls(
        version,
        crate::edition::DEFAULT_R2_PUBLIC_BASE,
        crate::edition::R2_RELEASE_SLUG,
    );
    let arm64 = cfg!(target_arch = "aarch64");
    let mut last_err = String::new();

    for url in urls {
        let resp = match client
            .get(&url)
            .timeout(Duration::from_secs(30))
            .send()
            .await
        {
            Ok(resp) => resp,
            Err(e) => {
                last_err = format!("请求下载清单失败: {e}");
                continue;
            }
        };
        if !resp.status().is_success() {
            last_err = format!("下载清单返回异常状态码: {}", resp.status());
            continue;
        }
        let text = match resp.text().await {
            Ok(text) => text,
            Err(e) => {
                last_err = format!("读取下载清单失败: {e}");
                continue;
            }
        };
        match parse_portable_download_entry(
            &text,
            version,
            arm64,
            crate::edition::DEFAULT_R2_PUBLIC_BASE,
        ) {
            Ok(entry) => return Ok(entry),
            Err(e) => last_err = e,
        }
    }

    Err(if last_err.is_empty() {
        "未能获取便携版更新清单".to_string()
    } else {
        last_err
    })
}

pub async fn download_portable_zip<F>(version: &str, mut on_progress: F) -> Result<Vec<u8>, String>
where
    F: FnMut(u64, Option<u64>),
{
    let entry = fetch_portable_download_entry(version).await?;
    let client = crate::proxy::http_client::https_only()?;
    let resp = client
        .get(&entry.url)
        .timeout(Duration::from_secs(300))
        .send()
        .await
        .map_err(|e| format!("下载便携版更新包失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("下载便携版更新包失败: HTTP {}", resp.status()));
    }

    let total = entry.size;
    let mut bytes = Vec::with_capacity(usize::try_from(total).unwrap_or(0));
    let mut downloaded: u64 = 0;
    let mut last_reported: u64 = 0;
    let mut stream = resp.bytes_stream();

    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| format!("读取便携版更新包数据失败: {e}"))?;
        downloaded = downloaded.saturating_add(chunk.len() as u64);
        if downloaded > MAX_PORTABLE_ZIP_BYTES {
            return Err("便携版更新包超过允许的大小上限，已中止下载".to_string());
        }
        bytes.extend_from_slice(&chunk);
        if downloaded.saturating_sub(last_reported) >= PORTABLE_PROGRESS_STEP_BYTES
            || downloaded == total
        {
            last_reported = downloaded;
            on_progress(downloaded, Some(total));
        }
    }
    if last_reported != downloaded {
        on_progress(downloaded, Some(total));
    }

    verify_portable_zip_bytes(&bytes, entry.size, &entry.sha256)?;
    Ok(bytes)
}

pub fn verify_dir_writable(dir: &Path) -> Result<(), String> {
    let probe = dir.join(format!(".oioi-update-write-test-{}", std::process::id()));
    let write_res = std::fs::File::create(&probe).and_then(|mut f| {
        f.write_all(b"ok")?;
        f.flush()
    });
    let _ = std::fs::remove_file(&probe);
    write_res.map_err(|_| {
        "当前便携版所在目录没有写入权限，请将文件夹移至桌面或用户目录后重试，或手动下载新版压缩包覆盖。"
            .to_string()
    })
}

pub fn cleanup_stale_portable_update_dirs_in(install_dir: &Path) {
    let Ok(entries) = std::fs::read_dir(install_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if (name_str.starts_with(PORTABLE_STAGING_PREFIX)
            || name_str.starts_with(PORTABLE_BACKUP_PREFIX))
            && entry.file_type().is_ok_and(|ft| ft.is_dir())
        {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

pub fn cleanup_stale_portable_update_dirs() {
    if !is_portable() {
        return;
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            cleanup_stale_portable_update_dirs_in(dir);
        }
    }
}

pub fn extract_portable_zip_to_staging(
    zip_bytes: &[u8],
    staging_dir: &Path,
    install_dir: &Path,
    target_exe_name: &str,
) -> Result<PathBuf, String> {
    if staging_dir.exists() {
        std::fs::remove_dir_all(staging_dir).map_err(|e| format!("清理更新临时目录失败: {e}"))?;
    }
    std::fs::create_dir_all(staging_dir).map_err(|e| format!("创建更新临时目录失败: {e}"))?;

    let mut archive = zip::ZipArchive::new(Cursor::new(zip_bytes))
        .map_err(|e| format!("打开便携版压缩包失败: {e}"))?;
    if archive.len() > MAX_PORTABLE_ZIP_ENTRIES {
        return Err("便携版压缩包内文件数量异常，已中止解压".to_string());
    }

    let mut total_uncompressed: u64 = 0;
    let mut root_exes: Vec<PathBuf> = Vec::new();

    for idx in 0..archive.len() {
        let mut entry = archive
            .by_index(idx)
            .map_err(|e| format!("读取压缩包条目失败: {e}"))?;
        let Some(rel_path) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            return Err("便携版压缩包包含不安全路径，已中止解压".to_string());
        };
        if rel_path
            .components()
            .any(|c| c.as_os_str().to_string_lossy() == "__MACOSX")
        {
            continue;
        }
        let out_path = staging_dir.join(&rel_path);
        if entry.is_dir() {
            std::fs::create_dir_all(&out_path).map_err(|e| format!("创建解压目录失败: {e}"))?;
            continue;
        }
        if let Some(parent) = out_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("创建解压父目录失败: {e}"))?;
        }
        let mut out_file =
            std::fs::File::create(&out_path).map_err(|e| format!("创建解压文件失败: {e}"))?;
        let mut buf = [0u8; 32 * 1024];
        loop {
            let n = entry
                .read(&mut buf)
                .map_err(|e| format!("解压便携版文件失败: {e}"))?;
            if n == 0 {
                break;
            }
            total_uncompressed = total_uncompressed.saturating_add(n as u64);
            if total_uncompressed > MAX_PORTABLE_ZIP_BYTES {
                return Err("便携版解压体积超过安全上限，已中止更新".to_string());
            }
            out_file
                .write_all(&buf[..n])
                .map_err(|e| format!("写入解压文件失败: {e}"))?;
        }
        drop(out_file);

        if rel_path.parent().is_none_or(|p| p.as_os_str().is_empty())
            && rel_path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
        {
            root_exes.push(out_path);
        }
    }

    let extracted_exe = if let Some(preferred) = root_exes.iter().find(|p| {
        p.file_name()
            .is_some_and(|name| name.eq_ignore_ascii_case("oioi-codex.exe"))
    }) {
        preferred.clone()
    } else if root_exes.len() == 1 {
        root_exes[0].clone()
    } else {
        return Err("便携版压缩包内未找到唯一的主程序 (.exe)".to_string());
    };

    let mut magic = [0u8; 2];
    let mut exe_file =
        std::fs::File::open(&extracted_exe).map_err(|e| format!("校验新程序失败: {e}"))?;
    exe_file
        .read_exact(&mut magic)
        .map_err(|_| "新程序文件头不完整，已中止更新".to_string())?;
    drop(exe_file);
    if &magic != b"MZ" {
        return Err("新程序不是有效的 Windows 可执行文件，已中止更新".to_string());
    }

    let final_exe = staging_dir.join(target_exe_name);
    let needs_rename = extracted_exe
        .file_name()
        .is_none_or(|name| !name.eq_ignore_ascii_case(target_exe_name));
    if needs_rename {
        std::fs::rename(&extracted_exe, &final_exe)
            .map_err(|e| format!("重命名新程序失败: {e}"))?;
    }

    let staged_ini = staging_dir.join("portable.ini");
    if !staged_ini.is_file() {
        let existing_ini = install_dir.join("portable.ini");
        if existing_ini.is_file() {
            std::fs::copy(&existing_ini, &staged_ini)
                .map_err(|e| format!("保留 portable.ini 失败: {e}"))?;
        } else {
            std::fs::write(&staged_ini, b"portable=true\n")
                .map_err(|e| format!("写入 portable.ini 失败: {e}"))?;
        }
    }

    Ok(final_exe)
}

const WINDOWS_PORTABLE_SWAP_SCRIPT: &str = r#"param(
  [Parameter(Mandatory = $true)][int]$ParentPid,
  [Parameter(Mandatory = $true)][string]$StagingDir,
  [Parameter(Mandatory = $true)][string]$InstallDir,
  [Parameter(Mandatory = $true)][string]$ExeName
)

$ErrorActionPreference = 'Stop'

$backupDir = Join-Path $InstallDir ".oioi-update-backup-$ParentPid"
$targetExe = Join-Path $InstallDir $ExeName
$backedUp = @()
$installed = @()

try {
  for ($i = 0; $i -lt 150; $i++) {
    if (-not (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue)) {
      break
    }
    Start-Sleep -Milliseconds 200
  }
  Start-Sleep -Milliseconds 300

  [System.IO.Directory]::CreateDirectory($backupDir) | Out-Null

  $stagedItems = Get-ChildItem -LiteralPath $StagingDir -Force
  if (-not $stagedItems -or $stagedItems.Count -eq 0) {
    throw 'Staging directory is empty'
  }

  foreach ($item in $stagedItems) {
    $dest = Join-Path $InstallDir $item.Name
    $bak = Join-Path $backupDir $item.Name
    if (Test-Path -LiteralPath $dest) {
      $moved = $false
      for ($attempt = 0; $attempt -lt 25; $attempt++) {
        try {
          Move-Item -LiteralPath $dest -Destination $bak -Force
          $backedUp += $item.Name
          $moved = $true
          break
        } catch {
          Start-Sleep -Milliseconds 200
        }
      }
      if (-not $moved) {
        throw "Failed to back up existing file: $($item.Name)"
      }
    }
  }

  foreach ($item in $stagedItems) {
    $dest = Join-Path $InstallDir $item.Name
    $moved = $false
    for ($attempt = 0; $attempt -lt 25; $attempt++) {
      try {
        Move-Item -LiteralPath $item.FullName -Destination $dest -Force
        $installed += $item.Name
        $moved = $true
        break
      } catch {
        Start-Sleep -Milliseconds 200
      }
    }
    if (-not $moved) {
      throw "Failed to install new file: $($item.Name)"
    }
  }

  Start-Process -FilePath $targetExe -WorkingDirectory $InstallDir | Out-Null
} catch {
  foreach ($name in $installed) {
    try {
      $dest = Join-Path $InstallDir $name
      if (Test-Path -LiteralPath $dest) {
        Remove-Item -LiteralPath $dest -Recurse -Force -ErrorAction SilentlyContinue
      }
    } catch {}
  }
  foreach ($name in $backedUp) {
    try {
      $bak = Join-Path $backupDir $name
      $dest = Join-Path $InstallDir $name
      if (Test-Path -LiteralPath $bak) {
        Move-Item -LiteralPath $bak -Destination $dest -Force -ErrorAction SilentlyContinue
      }
    } catch {}
  }
  if (Test-Path -LiteralPath $targetExe) {
    try {
      Start-Process -FilePath $targetExe -WorkingDirectory $InstallDir | Out-Null
    } catch {}
  }
} finally {
  Start-Sleep -Milliseconds 400
  try {
    if (Test-Path -LiteralPath $StagingDir) {
      Remove-Item -LiteralPath $StagingDir -Recurse -Force -ErrorAction SilentlyContinue
    }
  } catch {}
  try {
    if (Test-Path -LiteralPath $backupDir) {
      Remove-Item -LiteralPath $backupDir -Recurse -Force -ErrorAction SilentlyContinue
    }
  } catch {}
  try {
    if ($PSCommandPath -and (Test-Path -LiteralPath $PSCommandPath)) {
      Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue
    }
  } catch {}
}
"#;

pub fn write_windows_portable_swap_script(temp_dir: &Path, pid: u32) -> Result<PathBuf, String> {
    let script_path = temp_dir.join(format!("oioi-portable-updater-{pid}.ps1"));
    let mut content = Vec::with_capacity(3 + WINDOWS_PORTABLE_SWAP_SCRIPT.len());
    content.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
    content.extend_from_slice(WINDOWS_PORTABLE_SWAP_SCRIPT.as_bytes());
    std::fs::write(&script_path, content).map_err(|e| format!("写入便携版更新脚本失败: {e}"))?;
    Ok(script_path)
}

#[cfg(target_os = "windows")]
pub fn spawn_windows_portable_swap(
    pid: u32,
    script_path: &Path,
    staging_dir: &Path,
    install_dir: &Path,
    exe_name: &str,
) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};

    const CREATE_NO_WINDOW: u32 = 0x08000000;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x00000200;

    let system_root = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    let candidate = system_root
        .join("System32")
        .join("WindowsPowerShell")
        .join("v1.0")
        .join("powershell.exe");
    let powershell = if candidate.is_file() {
        candidate
    } else {
        PathBuf::from("powershell.exe")
    };

    Command::new(powershell)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-WindowStyle",
            "Hidden",
            "-File",
        ])
        .arg(script_path)
        .arg(pid.to_string())
        .arg(staging_dir)
        .arg(install_dir)
        .arg(exe_name)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP)
        .spawn()
        .map_err(|e| format!("启动便携版更新助手失败: {e}"))?;

    Ok(())
}

/// 检查并下载最新版本，放进缓存，然后通知前端和托盘。已经下好同一版本就直接返回。
/// 同时只跑一份：正在下载时再调用，返回当前缓存（可能为空）。
pub async fn download_latest(app: &AppHandle) -> Result<Option<ReadyUpdate>, String> {
    if DOWNLOADING.swap(true, Ordering::SeqCst) {
        return Ok(ready());
    }
    let _flag = DownloadingFlag;

    let Some(update) = build_updater(app)?
        .check()
        .await
        .map_err(|e| format!("检查更新失败: {e}"))?
    else {
        // 已是最新（或缓存的版本被撤回了）：缓存的包不能再装。
        discard_pending(app);
        return Ok(None);
    };

    let cached_same_version = pending_guard()
        .as_ref()
        .is_some_and(|pending| pending.version() == update.version);
    if cached_same_version {
        return Ok(ready());
    }

    log::info!("后台下载应用更新: {}", update.version);
    let ready_update = ReadyUpdate {
        version: update.version.clone(),
        notes: update.body.clone(),
    };

    let payload = if is_windows_portable() {
        let bytes = download_portable_zip(&update.version, |_, _| {}).await?;
        PendingPayload::Portable {
            version: update.version.clone(),
            notes: update.body.clone(),
            bytes,
        }
    } else {
        // download() 内部会校验签名，拿到字节即说明包可信。
        let bytes = update
            .download(|_, _| {}, || {})
            .await
            .map_err(|e| format!("下载更新失败: {e}"))?;
        PendingPayload::Tauri {
            update: Box::new(update),
            bytes,
        }
    };

    log::info!("应用更新已下载，等待用户确认安装: {}", ready_update.version);
    *pending_guard() = Some(payload);

    let _ = app.emit(UPDATE_READY_EVENT, Some(&ready_update));
    crate::tray::refresh_tray_menu(app);
    Ok(Some(ready_update))
}

/// 开关打开时，启动一分钟后检查一次，之后每 6 小时一次。
///
/// 开发构建不跑：dev 和正式版共用 `~/.oioi-codex/settings.json`，开着开关的话每次 `pnpm dev`
/// 都会下一遍正式安装包，而 dev 二进制根本装不了。需要时在关于页手动触发。
pub fn spawn_background_loop(app: AppHandle) {
    if cfg!(debug_assertions) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_CHECK_DELAY).await;
        loop {
            if enabled() && auto_install_supported() {
                if let Err(e) = download_latest(&app).await {
                    log::warn!("自动更新下载失败: {e}");
                }
            }
            tokio::time::sleep(CHECK_INTERVAL).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_one_install_runs_at_a_time_and_failure_releases_it() {
        let first = begin_install().expect("first install gets the slot");
        assert!(is_installing());
        assert!(status(false).installing);
        assert!(begin_install().is_none(), "second entry point is refused");
        // 被拒的那次不能顺手把锁放掉，第三个入口照样要被拒
        assert!(is_installing());
        assert!(
            begin_install().is_none(),
            "third entry point is refused too"
        );
        drop(first); // 安装失败返回
        assert!(!is_installing());
        assert!(!status(false).installing);

        let mut again = begin_install().expect("second slot after failure");
        again.mark_restarting();
        drop(again);
        assert!(is_installing());
        assert!(status(false).installing);
        INSTALLING.store(false, Ordering::SeqCst);
    }

    fn build_test_zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut cursor = Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut cursor);
            let options = zip::write::SimpleFileOptions::default();
            for (name, data) in entries {
                writer.start_file(*name, options).expect("start zip entry");
                writer.write_all(data).expect("write zip entry");
            }
            writer.finish().expect("finish zip");
        }
        cursor.into_inner()
    }

    fn sample_manifest(version: &str, url: &str, size: u64, sha256: &str) -> String {
        serde_json::json!({
            "version": version,
            "downloads": {
                "win_x64_portable": {
                    "filename": format!("OiOi-Codex-v{version}-Windows-Portable.zip"),
                    "url": url,
                    "size": size,
                    "sha256": sha256
                },
                "win_arm64_portable": {
                    "filename": format!("OiOi-Codex-v{version}-Windows-arm64-Portable.zip"),
                    "url": url,
                    "size": size,
                    "sha256": sha256
                }
            }
        })
        .to_string()
    }

    #[test]
    fn downloads_manifest_urls_prefers_versioned_then_latest() {
        let urls = downloads_manifest_urls(
            "v0.4.65",
            "https://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev/",
            "oioi-codex",
        );
        assert_eq!(
            urls,
            [
                "https://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev/releases/oioi-codex/v0.4.65/downloads.json".to_string(),
                "https://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev/releases/oioi-codex/downloads.json".to_string(),
            ]
        );
    }

    #[test]
    fn parse_portable_download_entry_validates_version_host_sha_and_size() {
        let base = "https://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev";
        let valid_url = format!("{base}/releases/oioi-codex/v0.4.65/OiOi-Codex.zip");
        let valid_sha = "a".repeat(64);
        let ok = parse_portable_download_entry(
            &sample_manifest("0.4.65", &valid_url, 2 * 1024 * 1024, &valid_sha),
            "v0.4.65",
            false,
            base,
        )
        .expect("valid x64 entry");
        assert_eq!(ok.url, valid_url);
        assert!(parse_portable_download_entry(
            &sample_manifest("0.4.65", &valid_url, 2 * 1024 * 1024, &valid_sha),
            "0.4.65",
            true,
            base,
        )
        .is_ok());

        // Wrong version
        assert!(parse_portable_download_entry(
            &sample_manifest("0.4.64", &valid_url, 2 * 1024 * 1024, &valid_sha),
            "0.4.65",
            false,
            base,
        )
        .is_err());

        // Non-HTTPS or wrong host
        assert!(parse_portable_download_entry(
            &sample_manifest(
                "0.4.65",
                "http://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev/a.zip",
                2 * 1024 * 1024,
                &valid_sha
            ),
            "0.4.65",
            false,
            base,
        )
        .is_err());
        assert!(parse_portable_download_entry(
            &sample_manifest(
                "0.4.65",
                "https://evil.example.com/a.zip",
                2 * 1024 * 1024,
                &valid_sha
            ),
            "0.4.65",
            false,
            base,
        )
        .is_err());

        // Invalid SHA-256 or size bounds
        assert!(parse_portable_download_entry(
            &sample_manifest("0.4.65", &valid_url, 2 * 1024 * 1024, "abcd"),
            "0.4.65",
            false,
            base,
        )
        .is_err());
        assert!(parse_portable_download_entry(
            &sample_manifest("0.4.65", &valid_url, 1024, &valid_sha),
            "0.4.65",
            false,
            base,
        )
        .is_err());
    }

    #[test]
    fn verify_portable_zip_bytes_checks_size_and_sha256() {
        let data = b"portable-zip-payload";
        let sha = hex_lower(&Sha256::digest(data));
        assert!(verify_portable_zip_bytes(data, data.len() as u64, &sha).is_ok());
        assert!(verify_portable_zip_bytes(data, data.len() as u64, &sha.to_uppercase()).is_ok());
        assert!(verify_portable_zip_bytes(data, (data.len() + 1) as u64, &sha).is_err());
        assert!(verify_portable_zip_bytes(data, data.len() as u64, &"0".repeat(64)).is_err());
    }

    #[test]
    fn extract_portable_zip_validates_pe_renames_exe_preserves_ini_and_blocks_zip_slip() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let install_dir = tmp.path().join("install");
        let staging_dir = install_dir.join(".oioi-update-staging-123");
        std::fs::create_dir_all(&install_dir).expect("create install dir");
        std::fs::write(
            install_dir.join("portable.ini"),
            b"portable=true\ncustom=1\n",
        )
        .expect("write existing ini");

        // Happy path: zip omits portable.ini -> preserves existing portable.ini and renames exe
        let zip_bytes = build_test_zip(&[
            ("oioi-codex.exe", b"MZ-test-binary"),
            ("vcruntime140.dll", b"dll"),
        ]);
        let staged_exe =
            extract_portable_zip_to_staging(&zip_bytes, &staging_dir, &install_dir, "MyApp.exe")
                .expect("extract happy path");
        assert_eq!(staged_exe, staging_dir.join("MyApp.exe"));
        assert!(staged_exe.is_file());
        assert!(staging_dir.join("vcruntime140.dll").is_file());
        assert_eq!(
            std::fs::read_to_string(staging_dir.join("portable.ini")).expect("read ini"),
            "portable=true\ncustom=1\n"
        );

        // Zip-slip path traversal must fail
        let bad_zip = build_test_zip(&[("../evil.exe", b"MZbad")]);
        assert!(extract_portable_zip_to_staging(
            &bad_zip,
            &staging_dir,
            &install_dir,
            "oioi-codex.exe"
        )
        .is_err());

        // Non-PE payload must fail
        let non_pe_zip = build_test_zip(&[("oioi-codex.exe", b"not-a-pe")]);
        assert!(extract_portable_zip_to_staging(
            &non_pe_zip,
            &staging_dir,
            &install_dir,
            "oioi-codex.exe"
        )
        .is_err());
    }

    #[test]
    fn cleanup_stale_dirs_and_swap_script_bom_work() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let stale_a = tmp.path().join(".oioi-update-staging-100");
        let stale_b = tmp.path().join(".oioi-update-backup-100");
        let keep_dir = tmp.path().join("keep-me");
        std::fs::create_dir_all(&stale_a).expect("create stale_a");
        std::fs::create_dir_all(&stale_b).expect("create stale_b");
        std::fs::create_dir_all(&keep_dir).expect("create keep_dir");

        cleanup_stale_portable_update_dirs_in(tmp.path());
        assert!(!stale_a.exists());
        assert!(!stale_b.exists());
        assert!(keep_dir.exists());

        let script = write_windows_portable_swap_script(tmp.path(), 4242).expect("write script");
        let raw = std::fs::read(&script).expect("read script");
        assert!(raw.starts_with(&[0xEF, 0xBB, 0xBF]));
        let text = std::str::from_utf8(&raw[3..]).expect("utf8 script");
        assert!(text.contains("-LiteralPath"));
        assert!(text.contains("[System.IO.Directory]::CreateDirectory"));
    }
}
