use std::collections::{HashMap, HashSet};
#[cfg(any(target_os = "macos", target_os = "windows", test))]
use std::path::Path;
#[cfg(target_os = "macos")]
use std::path::PathBuf;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha1::{Digest, Sha1};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::{watch, Mutex};
use url::Url;
use uuid::Uuid;

use crate::oioi_account::OiOiDesktopAppStatus;

const WS_GUID: &str = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_HTTP_HEADER_BYTES: usize = 16 * 1024;
const MAX_CDP_MESSAGE_BYTES: usize = 4 * 1024 * 1024;
const CDP_DISCOVERY_TIMEOUT: Duration = Duration::from_secs(15);
const CDP_PAGE_READY_TIMEOUT: Duration = Duration::from_secs(10);
const STALE_MODEL_CONFIG_RESTART_MESSAGE_ZH: &str = "检测到 Codex 模型或模式配置已更新，需要先关闭并重新启动客户端才能加载最新模型列表与免代理汉化。\n\n请确认已保存客户端中未提交的内容后再继续。";

const I18N_PRELUDE_JS: &str = r#"(function () {
  var configId = '72216192';
  var locale = 'zh-CN';
  var st = globalThis.__oioiZhState || {
    patchedClients: 0,
    patchedConfigs: 0,
    patchedProto: false,
    timerStarted: false
  };
  globalThis.__oioiZhState = st;

  function wrapConfig(cfg) {
    if (!cfg || (typeof cfg !== 'object' && typeof cfg !== 'function')) return cfg;
    if (cfg.__oioiZhCfg) return cfg;
    try {
      Object.defineProperty(cfg, '__oioiZhCfg', { value: true, configurable: true });
    } catch (_) {}
    if (typeof cfg.get === 'function') {
      var origGet = cfg.get;
      try {
        Object.defineProperty(cfg, 'get', {
          configurable: true,
          value: function (key, fallback) {
            if (key === 'enable_i18n') return true;
            if (key === 'locale_source') return 'SYSTEM';
            return origGet.call(this, key, fallback);
          }
        });
      } catch (_) {}
    }
    try {
      if (cfg.value && typeof cfg.value === 'object') {
        cfg.value.enable_i18n = true;
        cfg.value.locale_source = 'SYSTEM';
      }
    } catch (_) {}
    st.patchedConfigs += 1;
    return cfg;
  }

  function wrapTarget(obj, isProto) {
    if (!obj || (typeof obj !== 'object' && typeof obj !== 'function')) return false;
    if (obj.__oioiZhWrapped) return false;
    var ok = false;
    ['getDynamicConfig', 'getLayer'].forEach(function (fnName) {
      if (typeof obj[fnName] === 'function') {
        var origFn = obj[fnName];
        try {
          Object.defineProperty(obj, fnName, {
            configurable: true,
            value: function (key) {
              var res = origFn.apply(this, arguments);
              return String(key) === configId ? wrapConfig(res) : res;
            }
          });
          ok = true;
        } catch (_) {}
      }
    });
    if (ok) {
      try {
        Object.defineProperty(obj, '__oioiZhWrapped', { value: true, configurable: true });
      } catch (_) {}
      if (isProto) st.patchedProto = true;
      else st.patchedClients += 1;
    }
    return ok;
  }

  function scanStatsig(emitUpdate) {
    var g = globalThis.__STATSIG__;
    if (!g || typeof g !== 'object') return;
    if (g.StatsigClient && g.StatsigClient.prototype) {
      wrapTarget(g.StatsigClient.prototype, true);
    }
    var list = [g, g.firstInstance, g.instance];
    if (g.instances && typeof g.instances === 'object') {
      Object.keys(g.instances).forEach(function (k) {
        list.push(g.instances[k]);
      });
    }
    list.forEach(function (client) {
      if (client && typeof client === 'object') {
        var didWrap = wrapTarget(client, false);
        if ((didWrap || emitUpdate) && typeof client.$emit === 'function') {
          try {
            client.$emit({ name: 'values_updated' });
          } catch (_) {}
        }
      }
    });
  }

  try {
    var desc = Object.getOwnPropertyDescriptor(globalThis, '__STATSIG__');
    if (!globalThis.__STATSIG__ && (!desc || desc.configurable)) {
      var holder;
      Object.defineProperty(globalThis, '__STATSIG__', {
        configurable: true,
        get: function () {
          return holder;
        },
        set: function (val) {
          holder = val;
          scanStatsig(false);
        }
      });
    } else {
      scanStatsig(true);
    }
  } catch (_) {
    scanStatsig(true);
  }

  try {
    Object.defineProperty(Navigator.prototype, 'language', {
      configurable: true,
      get: function () {
        return locale;
      }
    });
    Object.defineProperty(Navigator.prototype, 'languages', {
      configurable: true,
      get: function () {
        return [locale, 'zh'];
      }
    });
  } catch (_) {}

  if (!st.timerStarted) {
    st.timerStarted = true;
    var fastTicks = 0;
    var fastTimer = setInterval(function () {
      scanStatsig(false);
      fastTicks += 1;
      if (fastTicks >= 240 || (st.patchedProto && st.patchedConfigs > 0)) {
        clearInterval(fastTimer);
        if (!st.patchedProto) {
          setInterval(function () {
            scanStatsig(false);
          }, 2000);
        }
      }
    }, 50);
  }
})();"#;

const APPLY_LOCALE_OVERRIDE_JS: &str = r#"(async function () {
  var targetLocale = 'zh-CN';
  try {
    var scripts = Array.from(document.querySelectorAll('script[type="module"][src]'));
    for (var i = 0; i < scripts.length; i++) {
      var srcUrl;
      try {
        srcUrl = new URL(scripts[i].src, location.href);
      } catch (_) {
        continue;
      }
      if (srcUrl.origin !== location.origin || !/\/assets\/[^/]+\.js$/.test(srcUrl.pathname)) {
        continue;
      }
      try {
        var entry = await import(srcUrl.href);
        var runtime = entry && entry.__webpack_require__;
        if (typeof runtime !== 'function' || !runtime.m) continue;
        var moduleIds = Object.keys(runtime.m);
        for (var j = 0; j < moduleIds.length; j++) {
          var id = moduleIds[j];
          var factory = runtime.m[id];
          if (typeof factory !== 'function') continue;
          var code = Function.prototype.toString.call(factory);
          if (
            code.indexOf('setAppServices') < 0 ||
            code.indexOf('appServices') < 0 ||
            code.indexOf('setAppHost') < 0
          ) {
            continue;
          }
          var owner = runtime(id);
          var services = owner && owner.appServices;
          if (!services || !services.settings || typeof services.settings.read !== 'function') {
            continue;
          }
          var current = await services.settings.read('localeOverride');
          var effective =
            current && typeof current.effective === 'string' ? current.effective.trim() : '';
          if (/^zh/i.test(effective)) {
            return JSON.stringify({ status: 'ok', changed: false, effective: effective });
          }
          if (typeof services.settings.write === 'function') {
            await services.settings.write('localeOverride', targetLocale);
            return JSON.stringify({ status: 'ok', changed: true, effective: targetLocale });
          }
        }
      } catch (_) {}
    }
  } catch (_) {}
  return JSON.stringify({ status: 'skipped' });
})()"#;

const VERIFY_ZH_UI_JS: &str = r#"(function () {
  var zhMarkers = [
    '新聊天', '新建聊天', '新任务', '新建任务', '定时任务',
    '插件', '技能', '设置', '自定义', '项目', '搜索',
    '常规', '应用语言', '跳转到内容', '最近', '此计算机'
  ];
  var enMarkers = [
    'New chat', 'New task', 'Scheduled', 'Automations',
    'Plugins', 'Skills', 'Customize', 'Settings',
    'General', 'App language'
  ];
  var labels = [];
  var cjkLabels = [];
  var seen = Object.create(null);
  document
    .querySelectorAll(
      'button,a,[role="button"],[role="tab"],[role="heading"],[role="menuitem"],[role="combobox"],h1,h2,span'
    )
    .forEach(function (el) {
      if (el.tagName === 'SPAN' && el.children.length > 0) return;
      if (!el.getClientRects().length) return;
      if (el.closest('[hidden],[aria-hidden="true"],[data-message-author-role],article')) return;
      var raw = [
        el.textContent,
        el.getAttribute('aria-label'),
        el.getAttribute('title'),
        el.getAttribute('placeholder')
      ];
      for (var i = 0; i < raw.length; i++) {
        var text = (raw[i] || '').trim().replace(/\s+/g, ' ');
        if (!text || text.length > 36 || seen[text]) continue;
        seen[text] = true;
        labels.push(text);
        if (/[\u4e00-\u9fff]/.test(text)) {
          cjkLabels.push(text);
        }
      }
    });
  var countMatches = function (markers) {
    var count = 0;
    for (var i = 0; i < markers.length; i++) {
      if (seen[markers[i]]) count += 1;
    }
    return count;
  };
  return JSON.stringify({
    lang: document.documentElement.lang || '',
    zhMarkers: countMatches(zhMarkers),
    enMarkers: countMatches(enMarkers),
    cjkCount: cjkLabels.length
  });
})()"#;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OiOiDesktopLaunchOutcome {
    LaunchedNormal,
    LaunchedZhVerified,
    LaunchedZhPending,
    ReusedZhSession,
    AlreadyRunningNeedsRestart,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiDesktopLaunchResult {
    pub app_name: String,
    pub outcome: OiOiDesktopLaunchOutcome,
    pub zh_enabled: bool,
    pub locale_confirmed: bool,
    pub cjk_control_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UiVerifyPayload {
    #[serde(default)]
    lang: String,
    #[serde(default)]
    zh_markers: usize,
    #[serde(default)]
    en_markers: usize,
    #[serde(default)]
    cjk_count: usize,
}

struct ManagedSession {
    port: u16,
    app_key: String,
    codex_revision: String,
    cancel_tx: watch::Sender<bool>,
}

fn codex_config_launch_fingerprint(catalog_revision: &str, config_text: &str) -> String {
    let mut payload = String::new();
    payload.push_str(&format!("{}:{catalog_revision}\n", catalog_revision.len()));
    match config_text.parse::<toml_edit::DocumentMut>() {
        Ok(doc) => {
            payload.push_str("parsed\n");
            for key in [
                "model",
                "model_provider",
                "openai_base_url",
                "model_catalog_json",
            ] {
                let value = doc.get(key).and_then(|item| item.as_str()).unwrap_or("");
                payload.push_str(&format!("{key}={}:{value}\n", value.len()));
            }
            let custom_base_url = doc
                .get("model_providers")
                .and_then(|item| item.as_table_like())
                .and_then(|table| table.get("custom"))
                .and_then(|item| item.as_table_like())
                .and_then(|table| table.get("base_url"))
                .and_then(|item| item.as_str())
                .unwrap_or("");
            payload.push_str(&format!(
                "custom_base_url={}:{custom_base_url}\n",
                custom_base_url.len()
            ));
        }
        Err(_) => {
            payload.push_str("raw\n");
            payload.push_str(&format!("{}:{config_text}", config_text.len()));
        }
    }
    crate::live::engine::sha256_hex(payload.as_bytes())
}

pub(crate) fn current_codex_desktop_config_revision() -> String {
    let catalog_revision = crate::services::provider::codex_client_catalog::revision();
    let config_text = crate::codex_config::read_codex_config_text().unwrap_or_default();
    codex_config_launch_fingerprint(&catalog_revision, &config_text)
}

const DESKTOP_LAUNCH_REV_FILENAME: &str = "codex-desktop-launch-rev.txt";

pub(crate) fn acknowledge_codex_desktop_config_revision_in(
    store: &crate::live::engine::DeviceStore,
) {
    let rev = current_codex_desktop_config_revision();
    if let Err(err) = crate::config::write_text_file(&store.file(DESKTOP_LAUNCH_REV_FILENAME), &rev)
    {
        log::warn!("[ZH] 写入桌面端启动配置修订号失败: {err}");
    }
}

pub(crate) fn acknowledge_codex_desktop_config_revision() {
    acknowledge_codex_desktop_config_revision_in(&crate::live::engine::DeviceStore::for_device());
}

pub(crate) fn seed_codex_desktop_config_revision_if_missing_in(
    store: &crate::live::engine::DeviceStore,
) {
    let path = store.file(DESKTOP_LAUNCH_REV_FILENAME);
    if !path.exists() {
        acknowledge_codex_desktop_config_revision_in(store);
    }
}

pub(crate) fn is_codex_desktop_config_revision_stale_in(
    store: &crate::live::engine::DeviceStore,
) -> bool {
    let path = store.file(DESKTOP_LAUNCH_REV_FILENAME);
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return false;
    };
    let saved = raw.trim();
    if saved.is_empty() {
        return false;
    }
    saved != current_codex_desktop_config_revision()
}

pub(crate) fn is_codex_desktop_config_revision_stale() -> bool {
    is_codex_desktop_config_revision_stale_in(&crate::live::engine::DeviceStore::for_device())
}

async fn is_desktop_config_revision_stale_blocking() -> bool {
    tokio::task::spawn_blocking(is_codex_desktop_config_revision_stale)
        .await
        .unwrap_or(false)
}

fn should_reuse_managed_session(
    force_restart: bool,
    session_app_key: &str,
    current_app_key: &str,
    session_revision: &str,
    current_revision: &str,
) -> bool {
    !force_restart && session_app_key == current_app_key && session_revision == current_revision
}

pub(crate) async fn clear_managed_session() {
    let prev = {
        let mut store = managed_session_store().lock().await;
        store.take()
    };
    if let Some(session) = prev {
        let _ = session.cancel_tx.send(true);
    }
}

pub(crate) fn list_running_desktop_pids(status: &OiOiDesktopAppStatus) -> Vec<u32> {
    list_running_main_pids(status)
}

pub(crate) fn terminate_running_desktop_app_blocking(
    status: &OiOiDesktopAppStatus,
) -> Result<(), String> {
    terminate_running_desktop_app(status)
}

static LAUNCH_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static MANAGED_SESSION: OnceLock<Mutex<Option<ManagedSession>>> = OnceLock::new();

fn launch_lock() -> &'static Mutex<()> {
    LAUNCH_LOCK.get_or_init(|| Mutex::new(()))
}

fn managed_session_store() -> &'static Mutex<Option<ManagedSession>> {
    MANAGED_SESSION.get_or_init(|| Mutex::new(None))
}

pub(crate) fn is_eligible_target_url(url: &str) -> bool {
    url.is_empty() || url == "about:blank" || url.starts_with("app://")
}

pub(crate) fn classify_verification_result(
    lang: &str,
    zh_markers: usize,
    en_markers: usize,
) -> bool {
    en_markers == 0
        && (zh_markers >= 2 || (lang.to_ascii_lowercase().starts_with("zh") && zh_markers >= 1))
}

fn validate_loopback_ws_url(ws_url: &str, expected_port: u16) -> Result<String, String> {
    let parsed = Url::parse(ws_url).map_err(|e| format!("无效的 CDP WebSocket 地址: {e}"))?;
    if parsed.scheme() != "ws" {
        return Err("CDP WebSocket 仅允许 ws:// 协议".to_string());
    }
    if parsed.host_str() != Some("127.0.0.1") {
        return Err("CDP WebSocket 仅允许连接到 127.0.0.1 回环地址".to_string());
    }
    if parsed.port() != Some(expected_port) {
        return Err(format!(
            "CDP WebSocket 端口不匹配 (期望 {expected_port}, 实际 {:?})",
            parsed.port()
        ));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("CDP WebSocket 地址不允许包含认证信息".to_string());
    }
    let path_and_query = match parsed.query() {
        Some(q) => format!("{}?{}", parsed.path(), q),
        None => parsed.path().to_string(),
    };
    Ok(path_and_query)
}

fn compute_websocket_accept(sec_key: &str) -> String {
    let mut hasher = Sha1::new();
    hasher.update(sec_key.as_bytes());
    hasher.update(WS_GUID.as_bytes());
    let digest = hasher.finalize();
    BASE64_STANDARD.encode(digest)
}

pub(crate) struct LoopbackWs {
    stream: TcpStream,
    read_buf: Vec<u8>,
}

impl LoopbackWs {
    pub(crate) async fn connect(ws_url: &str, expected_port: u16) -> Result<Self, String> {
        let path_and_query = validate_loopback_ws_url(ws_url, expected_port)?;
        let mut stream = tokio::time::timeout(
            Duration::from_secs(5),
            TcpStream::connect(("127.0.0.1", expected_port)),
        )
        .await
        .map_err(|_| "连接本机 CDP WebSocket 超时".to_string())?
        .map_err(|e| format!("连接本机 CDP WebSocket 失败: {e}"))?;

        let key_bytes = *Uuid::new_v4().as_bytes();
        let sec_key = BASE64_STANDARD.encode(key_bytes);
        let expected_accept = compute_websocket_accept(&sec_key);

        let request = format!(
            "GET {path_and_query} HTTP/1.1\r\n\
             Host: 127.0.0.1:{expected_port}\r\n\
             Upgrade: websocket\r\n\
             Connection: Upgrade\r\n\
             Origin: http://127.0.0.1:{expected_port}\r\n\
             Sec-WebSocket-Key: {sec_key}\r\n\
             Sec-WebSocket-Version: 13\r\n\r\n"
        );
        tokio::time::timeout(Duration::from_secs(5), stream.write_all(request.as_bytes()))
            .await
            .map_err(|_| "发送 CDP WebSocket 握手请求超时".to_string())?
            .map_err(|e| format!("发送 CDP WebSocket 握手请求失败: {e}"))?;

        let mut raw = Vec::with_capacity(1024);
        let mut chunk = [0u8; 1024];
        let header_end = tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                    return Ok::<usize, String>(pos);
                }
                if raw.len() >= MAX_HTTP_HEADER_BYTES {
                    return Err("CDP WebSocket 握手响应头过大".to_string());
                }
                let n = stream
                    .read(&mut chunk)
                    .await
                    .map_err(|e| format!("读取 CDP WebSocket 握手响应失败: {e}"))?;
                if n == 0 {
                    return Err("CDP WebSocket 握手期间连接提前关闭".to_string());
                }
                raw.extend_from_slice(&chunk[..n]);
            }
        })
        .await
        .map_err(|_| "等待 CDP WebSocket 握手响应超时".to_string())??;

        let head_str = std::str::from_utf8(&raw[..header_end])
            .map_err(|_| "CDP WebSocket 握手响应包含非 UTF-8 字符".to_string())?;
        let mut lines = head_str.split("\r\n");
        let status_line = lines.next().unwrap_or_default();
        if !status_line.contains(" 101 ") {
            return Err(format!("CDP WebSocket 握手被拒绝: {status_line}"));
        }
        let mut accept_ok = false;
        for line in lines {
            if let Some((name, val)) = line.split_once(':') {
                if name.trim().eq_ignore_ascii_case("sec-websocket-accept")
                    && val.trim() == expected_accept
                {
                    accept_ok = true;
                    break;
                }
            }
        }
        if !accept_ok {
            return Err("CDP WebSocket 握手 Sec-WebSocket-Accept 校验失败".to_string());
        }

        let leftover = raw[header_end + 4..].to_vec();
        Ok(Self {
            stream,
            read_buf: leftover,
        })
    }

    pub(crate) async fn send_text(&mut self, text: &str) -> Result<(), String> {
        self.send_frame(0x1, text.as_bytes()).await
    }

    async fn send_frame(&mut self, opcode: u8, payload: &[u8]) -> Result<(), String> {
        let len = payload.len();
        let mut frame = Vec::with_capacity(14 + len);
        frame.push(0x80 | (opcode & 0x0F));
        if len < 126 {
            frame.push(0x80 | (len as u8));
        } else if len <= u16::MAX as usize {
            frame.push(0x80 | 126);
            frame.extend_from_slice(&(len as u16).to_be_bytes());
        } else {
            frame.push(0x80 | 127);
            frame.extend_from_slice(&(len as u64).to_be_bytes());
        }
        let uuid_bytes = *Uuid::new_v4().as_bytes();
        let mask = [uuid_bytes[0], uuid_bytes[1], uuid_bytes[2], uuid_bytes[3]];
        frame.extend_from_slice(&mask);
        for (idx, b) in payload.iter().enumerate() {
            frame.push(b ^ mask[idx & 3]);
        }
        tokio::time::timeout(Duration::from_secs(5), async {
            self.stream.write_all(&frame).await?;
            self.stream.flush().await
        })
        .await
        .map_err(|_| "发送 CDP WebSocket 数据超时".to_string())?
        .map_err(|e| format!("发送 CDP WebSocket 数据失败: {e}"))
    }

    async fn read_exact_buffered(&mut self, needed: usize) -> Result<Vec<u8>, String> {
        while self.read_buf.len() < needed {
            let mut tmp = [0u8; 8192];
            let n = self
                .stream
                .read(&mut tmp)
                .await
                .map_err(|e| format!("读取 CDP WebSocket 数据失败: {e}"))?;
            if n == 0 {
                return Err("CDP WebSocket 连接已关闭".to_string());
            }
            self.read_buf.extend_from_slice(&tmp[..n]);
        }
        let out: Vec<u8> = self.read_buf.drain(..needed).collect();
        Ok(out)
    }

    pub(crate) async fn recv_text(&mut self, timeout: Duration) -> Result<String, String> {
        tokio::time::timeout(timeout, self.recv_text_inner())
            .await
            .map_err(|_| "等待 CDP WebSocket 消息超时".to_string())?
    }

    async fn recv_text_inner(&mut self) -> Result<String, String> {
        let mut msg_buf: Vec<u8> = Vec::new();
        let mut reading_fragmented = false;

        loop {
            let hdr = self.read_exact_buffered(2).await?;
            let fin = (hdr[0] & 0x80) != 0;
            let opcode = hdr[0] & 0x0F;
            let masked = (hdr[1] & 0x80) != 0;
            let len_code = hdr[1] & 0x7F;

            let payload_len: usize = match len_code {
                0..=125 => len_code as usize,
                126 => {
                    let ext = self.read_exact_buffered(2).await?;
                    u16::from_be_bytes([ext[0], ext[1]]) as usize
                }
                _ => {
                    let ext = self.read_exact_buffered(8).await?;
                    let raw_len = u64::from_be_bytes([
                        ext[0], ext[1], ext[2], ext[3], ext[4], ext[5], ext[6], ext[7],
                    ]);
                    usize::try_from(raw_len)
                        .map_err(|_| "CDP WebSocket 帧长度超出限制".to_string())?
                }
            };

            if payload_len > MAX_CDP_MESSAGE_BYTES {
                return Err("CDP WebSocket 单帧长度超出上限".to_string());
            }

            let mask_key = if masked {
                let mk = self.read_exact_buffered(4).await?;
                Some([mk[0], mk[1], mk[2], mk[3]])
            } else {
                None
            };

            let mut payload = if payload_len > 0 {
                self.read_exact_buffered(payload_len).await?
            } else {
                Vec::new()
            };

            if let Some(mk) = mask_key {
                for (i, b) in payload.iter_mut().enumerate() {
                    *b ^= mk[i & 3];
                }
            }

            match opcode {
                0x9 => {
                    // Ping -> reply masked Pong with identical payload
                    self.send_frame(0xA, &payload).await?;
                }
                0xA => {
                    // Pong -> ignore
                }
                0x8 => {
                    return Err("CDP WebSocket 服务端主动关闭".to_string());
                }
                0x1 | 0x2 => {
                    if reading_fragmented {
                        return Err("CDP WebSocket 收到意外的非续帧".to_string());
                    }
                    if fin {
                        return String::from_utf8(payload)
                            .map_err(|_| "CDP WebSocket 消息包含无效 UTF-8".to_string());
                    }
                    msg_buf.extend_from_slice(&payload);
                    reading_fragmented = true;
                }
                0x0 => {
                    if !reading_fragmented {
                        return Err("CDP WebSocket 收到孤立续帧".to_string());
                    }
                    if msg_buf.len() + payload.len() > MAX_CDP_MESSAGE_BYTES {
                        return Err("CDP WebSocket 分片消息总长度超出上限".to_string());
                    }
                    msg_buf.extend_from_slice(&payload);
                    if fin {
                        return String::from_utf8(msg_buf)
                            .map_err(|_| "CDP WebSocket 分片消息包含无效 UTF-8".to_string());
                    }
                }
                _ => {}
            }
        }
    }
}

struct CdpClient {
    ws: LoopbackWs,
    next_id: u64,
    pending_events: Vec<Value>,
}

impl CdpClient {
    fn new(ws: LoopbackWs) -> Self {
        Self {
            ws,
            next_id: 0,
            pending_events: Vec::new(),
        }
    }

    async fn call(
        &mut self,
        method: &str,
        params: Value,
        session_id: Option<&str>,
    ) -> Result<Value, String> {
        self.next_id += 1;
        let id = self.next_id;
        let mut req = json!({
            "id": id,
            "method": method,
            "params": params,
        });
        if let Some(sid) = session_id {
            req["sessionId"] = json!(sid);
        }
        self.ws.send_text(&req.to_string()).await?;

        let deadline = Instant::now() + Duration::from_secs(6);
        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err(format!("CDP 调用 {method} 超时"));
            }
            let raw = self.ws.recv_text(remaining).await?;
            let Ok(msg) = serde_json::from_str::<Value>(&raw) else {
                continue;
            };
            if msg.get("id").and_then(Value::as_u64) == Some(id) {
                if let Some(err) = msg.get("error") {
                    return Err(format!("CDP {method} 返回错误: {err}"));
                }
                return Ok(msg.get("result").cloned().unwrap_or(Value::Null));
            }
            if msg.get("method").is_some() {
                self.pending_events.push(msg);
            }
        }
    }

    fn drain_events(&mut self) -> Vec<Value> {
        std::mem::take(&mut self.pending_events)
    }

    async fn pump_events(&mut self, timeout: Duration) -> Vec<Value> {
        if let Ok(raw) = self.ws.recv_text(timeout).await {
            if let Ok(msg) = serde_json::from_str::<Value>(&raw) {
                if msg.get("method").is_some() {
                    self.pending_events.push(msg);
                }
            }
        }
        self.drain_events()
    }
}

#[cfg(any(target_os = "macos", test))]
pub(crate) fn parse_macos_main_pids(ps_output: &str, expected_executables: &[String]) -> Vec<u32> {
    let self_pid = std::process::id();
    let mut pids = Vec::new();
    for line in ps_output.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut split_idx = None;
        for (idx, ch) in trimmed.char_indices() {
            if ch.is_whitespace() {
                split_idx = Some(idx);
                break;
            }
        }
        let Some(idx) = split_idx else {
            continue;
        };
        let Ok(pid) = trimmed[..idx].trim().parse::<u32>() else {
            continue;
        };
        if pid == 0 || pid == self_pid {
            continue;
        }
        let cmd = trimmed[idx..].trim_start();
        let matches_main = expected_executables.iter().any(|exe| {
            !exe.is_empty()
                && (cmd == exe
                    || (cmd.starts_with(exe.as_str())
                        && cmd.as_bytes().get(exe.len()).is_some_and(|b| *b == b' ')))
        });
        if matches_main && !pids.contains(&pid) {
            pids.push(pid);
        }
    }
    pids
}

#[cfg(any(target_os = "windows", test))]
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "PascalCase")]
struct WindowsProcessRow {
    #[serde(default)]
    process_id: u32,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    executable_path: Option<String>,
}

#[cfg(any(target_os = "windows", test))]
pub(crate) fn parse_windows_main_pids_json(
    raw: &str,
    install_dir: Option<&str>,
    expected_exe: Option<&str>,
) -> Vec<u32> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "null" {
        return Vec::new();
    }
    let rows: Vec<WindowsProcessRow> =
        if let Ok(list) = serde_json::from_str::<Vec<WindowsProcessRow>>(trimmed) {
            list
        } else if let Ok(single) = serde_json::from_str::<WindowsProcessRow>(trimmed) {
            vec![single]
        } else {
            return Vec::new();
        };

    let norm = |s: &str| s.trim().replace('/', "\\").to_ascii_lowercase();
    let expected_exe_norm = expected_exe.map(norm).filter(|s| !s.is_empty());
    let install_dir_norm = install_dir
        .map(|s| norm(s).trim_end_matches('\\').to_string())
        .filter(|s| !s.is_empty());

    let self_pid = std::process::id();
    let mut pids = Vec::new();
    for row in rows {
        if row.process_id == 0 || row.process_id == self_pid {
            continue;
        }
        let name_lower = row
            .name
            .as_deref()
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase();
        if name_lower != "chatgpt.exe" && name_lower != "codex.exe" {
            continue;
        }
        let exe_norm = row.executable_path.as_deref().map(norm).unwrap_or_default();
        if exe_norm.is_empty() {
            if name_lower == "chatgpt.exe" && !pids.contains(&row.process_id) {
                pids.push(row.process_id);
            }
            continue;
        }
        if exe_norm.contains("\\resources\\")
            || exe_norm.contains("\\codex-cli\\")
            || exe_norm.contains("\\helpers\\")
        {
            continue;
        }
        let matches_expected = expected_exe_norm
            .as_deref()
            .is_some_and(|exp| exe_norm == exp)
            || install_dir_norm
                .as_deref()
                .is_some_and(|dir| exe_norm == dir || exe_norm.starts_with(&format!("{dir}\\")))
            || (exe_norm.contains("\\windowsapps\\openai.codex")
                && !exe_norm.contains("\\windowsapps\\openai.codexprimaryruntime"))
            || exe_norm.contains("\\windowsapps\\openai.chatgpt")
            || exe_norm.ends_with("\\chatgpt\\chatgpt.exe")
            || exe_norm.ends_with("\\codex\\codex.exe");
        if matches_expected && !pids.contains(&row.process_id) {
            pids.push(row.process_id);
        }
    }
    pids
}

#[cfg(any(target_os = "windows", test))]
pub(crate) fn extract_app_id_from_appx_manifest(xml: &str) -> Option<String> {
    let search_slice = if let Some(pos) = xml.find("<Applications") {
        &xml[pos..]
    } else {
        xml
    };
    let mut cursor = search_slice;
    while let Some(tag_start) = cursor.find("<Application") {
        let after = &cursor[tag_start + "<Application".len()..];
        let next_char = after.chars().next();
        if !matches!(next_char, Some(c) if c.is_whitespace() || c == '>') {
            cursor = after;
            continue;
        }
        let tag_end = after.find('>')?;
        let tag_body = &after[..tag_end];
        for attr in ["Id=\"", "Id='"] {
            let quote = attr.chars().last()?;
            if let Some(id_pos) = tag_body.find(attr) {
                let rest = &tag_body[id_pos + attr.len()..];
                if let Some(end_quote) = rest.find(quote) {
                    let candidate = rest[..end_quote].trim();
                    if !candidate.is_empty()
                        && candidate.len() <= 128
                        && candidate
                            .chars()
                            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
                    {
                        return Some(candidate.to_string());
                    }
                }
            }
        }
        cursor = &after[tag_end..];
    }
    None
}

#[cfg(any(target_os = "windows", test))]
pub(crate) fn resolve_windows_msix_aumid(
    install_dir: Option<&Path>,
    launch_target: &str,
) -> Option<String> {
    let rest = launch_target.trim().strip_prefix("shell:AppsFolder\\")?;
    let (family, fallback_id) = match rest.split_once('!') {
        Some((fam, id)) => (fam.trim(), id.trim()),
        None => (rest.trim(), "App"),
    };
    if family.is_empty()
        || !family
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    {
        return None;
    }

    if let Some(dir) = install_dir {
        let manifest_path = dir.join("AppxManifest.xml");
        if let Ok(xml) = std::fs::read_to_string(&manifest_path) {
            if let Some(app_id) = extract_app_id_from_appx_manifest(&xml) {
                return Some(format!("{family}!{app_id}"));
            }
        }
    }

    let app_id = if !fallback_id.is_empty()
        && fallback_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    {
        fallback_id
    } else {
        "App"
    };
    Some(format!("{family}!{app_id}"))
}

#[cfg(target_os = "macos")]
fn collect_macos_expected_executables(status: &OiOiDesktopAppStatus) -> Vec<String> {
    let mut bundles: Vec<PathBuf> = Vec::new();
    for raw in [status.launch_target.as_deref(), status.path.as_deref()]
        .into_iter()
        .flatten()
    {
        let p = PathBuf::from(raw.trim());
        if p.extension().and_then(|s| s.to_str()) == Some("app") {
            bundles.push(p);
        }
    }
    bundles.push(PathBuf::from("/Applications/ChatGPT.app"));
    bundles.push(PathBuf::from("/Applications/Codex.app"));
    if let Some(home) = dirs::home_dir() {
        let user_apps = home.join("Applications");
        bundles.push(user_apps.join("ChatGPT.app"));
        bundles.push(user_apps.join("Codex.app"));
    }

    let mut exes = Vec::new();
    let mut push_exe = |p: PathBuf| {
        let raw = p.to_string_lossy().into_owned();
        if !exes.contains(&raw) {
            exes.push(raw);
        }
        if let Ok(canon) = std::fs::canonicalize(&p) {
            let c = canon.to_string_lossy().into_owned();
            if !exes.contains(&c) {
                exes.push(c);
            }
        }
    };

    for bundle in bundles {
        for bin in ["ChatGPT", "Codex"] {
            push_exe(bundle.join("Contents/MacOS").join(bin));
        }
        if let Some(stem) = bundle.file_stem().and_then(|s| s.to_str()) {
            push_exe(bundle.join("Contents/MacOS").join(stem));
        }
    }
    exes
}

#[cfg(target_os = "macos")]
fn list_running_main_pids(status: &OiOiDesktopAppStatus) -> Vec<u32> {
    let exes = collect_macos_expected_executables(status);
    let Ok(out) = std::process::Command::new("/bin/ps")
        .args(["-axo", "pid=,command="])
        .output()
    else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    let text = String::from_utf8_lossy(&out.stdout);
    parse_macos_main_pids(&text, &exes)
}

#[cfg(target_os = "macos")]
fn terminate_running_desktop_app(status: &OiOiDesktopAppStatus) -> Result<(), String> {
    let initial = list_running_main_pids(status);
    if initial.is_empty() {
        return Ok(());
    }
    for pid in &initial {
        let _ = std::process::Command::new("/bin/kill")
            .args(["-TERM", &pid.to_string()])
            .status();
    }
    let term_deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < term_deadline {
        if list_running_main_pids(status).is_empty() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(200));
    }

    // Re-verify still-live PIDs against expected executables before SIGKILL (guards against PID reuse).
    let remaining: Vec<u32> = list_running_main_pids(status)
        .into_iter()
        .filter(|pid| initial.contains(pid))
        .collect();
    if remaining.is_empty() {
        return Ok(());
    }
    for pid in &remaining {
        let _ = std::process::Command::new("/bin/kill")
            .args(["-KILL", &pid.to_string()])
            .status();
    }
    let kill_deadline = Instant::now() + Duration::from_secs(3);
    while Instant::now() < kill_deadline {
        if list_running_main_pids(status).is_empty() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    Err("未能关闭正在运行的 ChatGPT 客户端，请手动退出后再试".to_string())
}

#[cfg(target_os = "windows")]
fn list_running_main_pids(status: &OiOiDesktopAppStatus) -> Vec<u32> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let Ok(out) = std::process::Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Get-CimInstance Win32_Process -Filter \"Name='ChatGPT.exe' OR Name='Codex.exe'\" | Select-Object ProcessId,Name,ExecutablePath | ConvertTo-Json -Compress",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    let expected_exe = status
        .launch_target
        .as_deref()
        .filter(|t| !t.starts_with("shell:AppsFolder\\"));
    parse_windows_main_pids_json(
        &String::from_utf8_lossy(&out.stdout),
        status.path.as_deref(),
        expected_exe,
    )
}

#[cfg(target_os = "windows")]
fn terminate_running_desktop_app(status: &OiOiDesktopAppStatus) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let initial = list_running_main_pids(status);
    if initial.is_empty() {
        return Ok(());
    }
    for pid in &initial {
        let _ = std::process::Command::new("taskkill.exe")
            .args(["/T", "/PID", &pid.to_string()])
            .creation_flags(CREATE_NO_WINDOW)
            .status();
    }
    let deadline = Instant::now() + Duration::from_millis(2500);
    while Instant::now() < deadline {
        if list_running_main_pids(status).is_empty() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(200));
    }

    let remaining: Vec<u32> = list_running_main_pids(status)
        .into_iter()
        .filter(|pid| initial.contains(pid))
        .collect();
    if remaining.is_empty() {
        return Ok(());
    }
    for pid in &remaining {
        let _ = std::process::Command::new("taskkill.exe")
            .args(["/F", "/T", "/PID", &pid.to_string()])
            .creation_flags(CREATE_NO_WINDOW)
            .status();
    }
    let force_deadline = Instant::now() + Duration::from_secs(3);
    while Instant::now() < force_deadline {
        if list_running_main_pids(status).is_empty() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    Err("未能关闭正在运行的 ChatGPT 客户端，请手动退出后再试".to_string())
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn list_running_main_pids(_status: &OiOiDesktopAppStatus) -> Vec<u32> {
    Vec::new()
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn terminate_running_desktop_app(_status: &OiOiDesktopAppStatus) -> Result<(), String> {
    Ok(())
}

#[cfg(target_os = "windows")]
fn to_wide_null(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(target_os = "windows")]
struct ComApartmentGuard(bool);

#[cfg(target_os = "windows")]
impl Drop for ComApartmentGuard {
    fn drop(&mut self) {
        if self.0 {
            unsafe {
                windows::Win32::System::Com::CoUninitialize();
            }
        }
    }
}

#[cfg(any(target_os = "windows", test))]
fn format_windows_msix_activation_error(label: &str, raw_err: &str) -> String {
    let upper = raw_err.to_ascii_uppercase();
    if upper.contains("0X80073D3C") {
        return format!(
            "以调试参数启动 {label} 失败（错误 0x80073D3C）：Windows 存在挂起待清理的旧版应用包，阻止重新注册。请先重启电脑（或注销 Windows 重新登录）后再试；若仍失败，请在开始菜单或应用设置中修复/重装 {label}。"
        );
    }
    if upper.contains("0X80073D02") {
        return format!(
            "以调试参数启动 {label} 失败（错误 0x80073D02）：应用包正被后台进程或系统更新占用。请在任务管理器结束残留进程或重启电脑后再试。"
        );
    }
    format!("以调试参数启动 {label} 失败: {raw_err}")
}

#[cfg(target_os = "windows")]
fn activate_windows_msix(aumid: &str, args: &str, label: &str) -> Result<u32, String> {
    use windows::core::PCWSTR;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CLSCTX_LOCAL_SERVER, COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::{
        ApplicationActivationManager, IApplicationActivationManager, AO_NOERRORUI,
    };

    const RPC_E_CHANGED_MODE_CODE: i32 = 0x8001_0106_u32 as i32;

    let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    let should_uninit = if hr.is_ok() {
        true
    } else if hr.0 == RPC_E_CHANGED_MODE_CODE {
        false
    } else {
        hr.ok()
            .map_err(|e| format!("初始化 Windows COM 失败: {e}"))?;
        false
    };
    let _guard = ComApartmentGuard(should_uninit);

    let manager: IApplicationActivationManager =
        unsafe { CoCreateInstance(&ApplicationActivationManager, None, CLSCTX_LOCAL_SERVER) }
            .map_err(|e| format!("创建 Windows 应用激活器失败: {e}"))?;

    let aumid_wide = to_wide_null(aumid);
    let args_wide = to_wide_null(args);
    let pid: u32 = unsafe {
        manager.ActivateApplication(
            PCWSTR(aumid_wide.as_ptr()),
            PCWSTR(args_wide.as_ptr()),
            AO_NOERRORUI,
        )
    }
    .map_err(|e| format_windows_msix_activation_error(label, &e.to_string()))?;
    Ok(pid)
}

fn build_debug_args(port: u16) -> Vec<String> {
    vec![
        format!("--remote-debugging-port={port}"),
        format!("--remote-allow-origins=http://127.0.0.1:{port}"),
        "--lang=zh-CN".to_string(),
    ]
}

fn spawn_desktop_with_args(status: &OiOiDesktopAppStatus, port: u16) -> Result<(), String> {
    let label = status.app_name.as_deref().unwrap_or("ChatGPT");
    let target = status
        .launch_target
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "未检测到桌面端启动目标".to_string())?;
    let args = build_debug_args(port);

    #[cfg(target_os = "macos")]
    {
        let bundle = Path::new(target);
        if !bundle.is_dir() {
            return Err(format!("未找到客户端路径: {target}"));
        }
        let status_code = std::process::Command::new("/usr/bin/open")
            .arg("-n")
            .arg(bundle)
            .arg("--args")
            .args(&args)
            .status()
            .map_err(|e| format!("启动 {label} 失败: {e}"))?;
        if !status_code.success() {
            return Err(format!(
                "启动 {label} 失败 (退出码 {:?})",
                status_code.code()
            ));
        }
        Ok(())
    }

    #[cfg(target_os = "windows")]
    {
        if target.starts_with("shell:AppsFolder\\") {
            let install_dir = status.path.as_deref().map(Path::new);
            let aumid = resolve_windows_msix_aumid(install_dir, target)
                .ok_or_else(|| "无效的 Windows 应用标识".to_string())?;
            let joined_args = args.join(" ");
            activate_windows_msix(&aumid, &joined_args, label)?;
            return Ok(());
        }
        let exe_path = Path::new(target);
        if !exe_path.is_file() {
            return Err(format!("未找到可执行客户端: {target}"));
        }
        std::process::Command::new(exe_path)
            .args(&args)
            .spawn()
            .map_err(|e| format!("启动 {label} 失败: {e}"))?;
        Ok(())
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (label, target, args);
        Err("当前操作系统暂不支持启动 ChatGPT 桌面软件".to_string())
    }
}

fn focus_existing_app_blocking(status: &OiOiDesktopAppStatus) {
    let Some(target) = status
        .launch_target
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return;
    };
    let label = status.app_name.as_deref().unwrap_or("ChatGPT");

    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("/usr/bin/open")
            .arg("-a")
            .arg(target)
            .status();
        let _ = label;
    }

    #[cfg(target_os = "windows")]
    {
        if target.starts_with("shell:AppsFolder\\") {
            let install_dir = status.path.as_deref().map(Path::new);
            if let Some(aumid) = resolve_windows_msix_aumid(install_dir, target) {
                let _ = activate_windows_msix(&aumid, "", label);
            }
        } else {
            let exe_path = Path::new(target);
            if exe_path.is_file() {
                let _ = std::process::Command::new(exe_path).spawn();
            }
        }
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (target, label);
    }
}

fn reserve_loopback_port() -> Result<u16, String> {
    let listener = std::net::TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("无法分配本地调试端口: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("读取本地调试端口失败: {e}"))?
        .port();
    Ok(port)
}

fn build_loopback_http_client(timeout: Duration) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .no_proxy()
        .timeout(timeout)
        .build()
        .map_err(|e| format!("初始化本机 HTTP 客户端失败: {e}"))
}

async fn fetch_cdp_version(client: &reqwest::Client, port: u16) -> Option<String> {
    let url = format!("http://127.0.0.1:{port}/json/version");
    let resp = client.get(&url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body = resp.json::<Value>().await.ok()?;
    let ws_url = body.get("webSocketDebuggerUrl")?.as_str()?.trim();
    if validate_loopback_ws_url(ws_url, port).is_ok() {
        Some(ws_url.to_string())
    } else {
        None
    }
}

async fn wait_for_cdp_ws_url(port: u16, timeout: Duration) -> Result<String, String> {
    let client = build_loopback_http_client(Duration::from_millis(600))?;
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if let Some(ws_url) = fetch_cdp_version(&client, port).await {
            return Ok(ws_url);
        }
        tokio::time::sleep(Duration::from_millis(80)).await;
    }
    Err("等待客户端调试端口就绪超时".to_string())
}

async fn inject_prelude_into_session(cdp: &mut CdpClient, sid: &str) {
    let _ = cdp.call("Page.enable", json!({}), Some(sid)).await;
    let _ = cdp
        .call(
            "Page.addScriptToEvaluateOnNewDocument",
            json!({ "source": I18N_PRELUDE_JS }),
            Some(sid),
        )
        .await;
    let _ = cdp
        .call(
            "Runtime.evaluate",
            json!({ "expression": I18N_PRELUDE_JS }),
            Some(sid),
        )
        .await;
}

async fn apply_locale_override(cdp: &mut CdpClient, sid: &str) {
    let _ = cdp
        .call(
            "Runtime.evaluate",
            json!({
                "expression": APPLY_LOCALE_OVERRIDE_JS,
                "awaitPromise": true,
                "returnByValue": true
            }),
            Some(sid),
        )
        .await;
}

async fn evaluate_zh_ui(cdp: &mut CdpClient, sid: &str) -> Option<(bool, UiVerifyPayload)> {
    let res = cdp
        .call(
            "Runtime.evaluate",
            json!({
                "expression": VERIFY_ZH_UI_JS,
                "returnByValue": true
            }),
            Some(sid),
        )
        .await
        .ok()?;
    let raw = res.pointer("/result/value").and_then(Value::as_str)?;
    let parsed = serde_json::from_str::<UiVerifyPayload>(raw).ok()?;
    let ok = classify_verification_result(&parsed.lang, parsed.zh_markers, parsed.en_markers);
    Some((ok, parsed))
}

async fn attach_and_inject_current_targets(
    cdp: &mut CdpClient,
    injected_sessions: &mut HashSet<String>,
) -> Result<Option<String>, String> {
    let _ = cdp
        .call(
            "Target.setAutoAttach",
            json!({
                "autoAttach": true,
                "waitForDebuggerOnStart": false,
                "flatten": true,
                "filter": [{ "type": "page", "exclude": false }]
            }),
            None,
        )
        .await?;

    let mut session_by_target: HashMap<String, String> = HashMap::new();
    let mut app_session: Option<String> = None;

    let deadline = Instant::now() + CDP_PAGE_READY_TIMEOUT;
    while Instant::now() < deadline {
        for ev in cdp.drain_events() {
            if ev.get("method").and_then(Value::as_str) == Some("Target.attachedToTarget") {
                if let (Some(sid), Some(info)) = (
                    ev.pointer("/params/sessionId").and_then(Value::as_str),
                    ev.pointer("/params/targetInfo"),
                ) {
                    let ttype = info.get("type").and_then(Value::as_str).unwrap_or_default();
                    let url = info.get("url").and_then(Value::as_str).unwrap_or_default();
                    let tid = info
                        .get("targetId")
                        .and_then(Value::as_str)
                        .unwrap_or_default();
                    if ttype == "page" && is_eligible_target_url(url) {
                        if !tid.is_empty() {
                            session_by_target.insert(tid.to_string(), sid.to_string());
                        }
                        if injected_sessions.insert(sid.to_string()) {
                            inject_prelude_into_session(cdp, sid).await;
                        }
                        if url.starts_with("app://") {
                            app_session = Some(sid.to_string());
                        }
                    }
                }
            }
        }

        if let Ok(targets_res) = cdp.call("Target.getTargets", json!({}), None).await {
            if let Some(infos) = targets_res.get("targetInfos").and_then(Value::as_array) {
                for info in infos {
                    let ttype = info.get("type").and_then(Value::as_str).unwrap_or_default();
                    let url = info.get("url").and_then(Value::as_str).unwrap_or_default();
                    let tid = info
                        .get("targetId")
                        .and_then(Value::as_str)
                        .unwrap_or_default();
                    if ttype != "page" || !is_eligible_target_url(url) || tid.is_empty() {
                        continue;
                    }
                    let sid = if let Some(existing) = session_by_target.get(tid) {
                        existing.clone()
                    } else if let Ok(att) = cdp
                        .call(
                            "Target.attachToTarget",
                            json!({ "targetId": tid, "flatten": true }),
                            None,
                        )
                        .await
                    {
                        if let Some(s) = att.get("sessionId").and_then(Value::as_str) {
                            session_by_target.insert(tid.to_string(), s.to_string());
                            s.to_string()
                        } else {
                            continue;
                        }
                    } else {
                        continue;
                    };

                    if injected_sessions.insert(sid.clone()) {
                        inject_prelude_into_session(cdp, &sid).await;
                    }
                    if url.starts_with("app://") {
                        app_session = Some(sid);
                    }
                }
            }
        }

        if app_session.is_some() {
            break;
        }
        let _ = cdp.pump_events(Duration::from_millis(180)).await;
    }

    Ok(app_session)
}

async fn verify_with_optional_reload(
    cdp: &mut CdpClient,
    sid: &str,
) -> (bool, Option<UiVerifyPayload>) {
    let mut last_payload: Option<UiVerifyPayload> = None;
    let first_deadline = Instant::now() + Duration::from_secs(3);
    while Instant::now() < first_deadline {
        if let Some((ok, payload)) = evaluate_zh_ui(cdp, sid).await {
            last_payload = Some(payload);
            if ok {
                return (true, last_payload);
            }
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
    }

    let needs_reload = last_payload
        .as_ref()
        .is_some_and(|p| p.en_markers > 0 && p.zh_markers == 0);
    if needs_reload && cdp.call("Page.reload", json!({}), Some(sid)).await.is_ok() {
        tokio::time::sleep(Duration::from_millis(900)).await;
        apply_locale_override(cdp, sid).await;
        let reload_deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < reload_deadline {
            if let Some((ok, payload)) = evaluate_zh_ui(cdp, sid).await {
                last_payload = Some(payload);
                if ok {
                    return (true, last_payload);
                }
            }
            tokio::time::sleep(Duration::from_millis(300)).await;
        }
    }

    (false, last_payload)
}

async fn watcher_inject_on_attach(
    ws: &mut LoopbackWs,
    next_id: &mut u64,
    sid: &str,
    url: &str,
) -> Result<(), String> {
    let mut send_req = |method: &str, params: Value| {
        *next_id += 1;
        json!({
            "id": *next_id,
            "method": method,
            "params": params,
            "sessionId": sid,
        })
        .to_string()
    };
    ws.send_text(&send_req("Page.enable", json!({}))).await?;
    ws.send_text(&send_req(
        "Page.addScriptToEvaluateOnNewDocument",
        json!({ "source": I18N_PRELUDE_JS }),
    ))
    .await?;
    ws.send_text(&send_req(
        "Runtime.evaluate",
        json!({ "expression": I18N_PRELUDE_JS }),
    ))
    .await?;
    if url.starts_with("app://") {
        ws.send_text(&send_req(
            "Runtime.evaluate",
            json!({ "expression": APPLY_LOCALE_OVERRIDE_JS, "awaitPromise": true }),
        ))
        .await?;
    }
    Ok(())
}

fn spawn_cdp_watcher(
    port: u16,
    initial_ws: LoopbackWs,
    initial_next_id: u64,
    mut cancel_rx: watch::Receiver<bool>,
) {
    tokio::spawn(async move {
        let mut ws = initial_ws;
        let mut next_id = initial_next_id;
        let mut known_sessions: HashSet<String> = HashSet::new();

        'outer: loop {
            loop {
                if *cancel_rx.borrow() {
                    break 'outer;
                }
                tokio::select! {
                    changed = cancel_rx.changed() => {
                        if changed.is_err() || *cancel_rx.borrow() {
                            break 'outer;
                        }
                    }
                    recv = ws.recv_text(Duration::from_secs(30)) => {
                        match recv {
                            Ok(raw) => {
                                if let Ok(msg) = serde_json::from_str::<Value>(&raw) {
                                    let method = msg.get("method").and_then(Value::as_str);
                                    if method == Some("Target.attachedToTarget") {
                                        if let (Some(sid), Some(info)) = (
                                            msg.pointer("/params/sessionId").and_then(Value::as_str),
                                            msg.pointer("/params/targetInfo"),
                                        ) {
                                            let ttype = info.get("type").and_then(Value::as_str).unwrap_or_default();
                                            let url = info.get("url").and_then(Value::as_str).unwrap_or_default();
                                            if ttype == "page"
                                                && is_eligible_target_url(url)
                                                && known_sessions.insert(sid.to_string())
                                                && watcher_inject_on_attach(
                                                    &mut ws,
                                                    &mut next_id,
                                                    sid,
                                                    url,
                                                )
                                                .await
                                                .is_err()
                                            {
                                                break;
                                            }
                                        }
                                    } else if method == Some("Target.detachedFromTarget") {
                                        if let Some(sid) = msg.pointer("/params/sessionId").and_then(Value::as_str) {
                                            known_sessions.remove(sid);
                                        }
                                    }
                                }
                            }
                            Err(err) if err.contains("超时") => {
                                continue;
                            }
                            Err(_) => {
                                break;
                            }
                        }
                    }
                }
            }

            // Reconnect up to 3 times with 1.5s interval in case renderer/WS restarted briefly.
            let mut reconnected = false;
            if let Ok(client) = build_loopback_http_client(Duration::from_millis(600)) {
                for _ in 0..3 {
                    tokio::select! {
                        changed = cancel_rx.changed() => {
                            if changed.is_err() || *cancel_rx.borrow() {
                                break 'outer;
                            }
                        }
                        _ = tokio::time::sleep(Duration::from_millis(1500)) => {}
                    }
                    if let Some(ws_url) = fetch_cdp_version(&client, port).await {
                        if let Ok(new_ws) = LoopbackWs::connect(&ws_url, port).await {
                            let mut cdp = CdpClient::new(new_ws);
                            let mut injected = HashSet::new();
                            if attach_and_inject_current_targets(&mut cdp, &mut injected)
                                .await
                                .is_ok()
                            {
                                ws = cdp.ws;
                                next_id = cdp.next_id;
                                known_sessions = injected;
                                reconnected = true;
                                break;
                            }
                        }
                    }
                }
            }
            if !reconnected {
                break;
            }
        }

        let mut guard = managed_session_store().lock().await;
        if guard.as_ref().is_some_and(|s| s.port == port) {
            *guard = None;
        }
    });
}

async fn try_reuse_managed_session(
    status: &OiOiDesktopAppStatus,
    app_name: &str,
    app_key: &str,
    current_revision: &str,
) -> (Option<OiOiDesktopLaunchResult>, bool) {
    let existing = {
        let guard = managed_session_store().lock().await;
        guard
            .as_ref()
            .filter(|s| s.app_key == app_key)
            .map(|s| (s.port, s.codex_revision.clone()))
    };
    let Some((existing_port, session_revision)) = existing else {
        return (None, false);
    };

    let Ok(client) = build_loopback_http_client(Duration::from_millis(600)) else {
        return (None, false);
    };
    let Some(ws_url) = fetch_cdp_version(&client, existing_port).await else {
        let mut guard = managed_session_store().lock().await;
        if let Some(stale) = guard.as_ref().filter(|s| s.port == existing_port) {
            let _ = stale.cancel_tx.send(true);
            *guard = None;
        }
        return (None, false);
    };

    if !should_reuse_managed_session(false, app_key, app_key, &session_revision, current_revision) {
        return (None, true);
    }

    let Ok(ws) = LoopbackWs::connect(&ws_url, existing_port).await else {
        return (None, false);
    };
    let mut cdp = CdpClient::new(ws);
    let mut injected = HashSet::new();
    let app_sid = attach_and_inject_current_targets(&mut cdp, &mut injected)
        .await
        .ok()
        .flatten();
    if let Some(ref sid) = app_sid {
        apply_locale_override(&mut cdp, sid).await;
    }
    let (locale_confirmed, cjk_control_count) = match app_sid {
        Some(ref sid) => match evaluate_zh_ui(&mut cdp, sid).await {
            Some((ok, payload)) => (ok, payload.cjk_count),
            None => (false, 0),
        },
        None => (false, 0),
    };
    let status_clone = status.clone();
    let _ = tokio::task::spawn_blocking(move || focus_existing_app_blocking(&status_clone)).await;

    (
        Some(OiOiDesktopLaunchResult {
            app_name: app_name.to_string(),
            outcome: OiOiDesktopLaunchOutcome::ReusedZhSession,
            zh_enabled: true,
            locale_confirmed,
            cjk_control_count,
            detail: None,
        }),
        false,
    )
}

async fn is_catalog_stale_blocking() -> bool {
    tokio::task::spawn_blocking(|| {
        crate::services::provider::codex_client_catalog::stale_clients(
            &crate::live::engine::DeviceStore::for_device(),
            true,
        )
        .is_some_and(|s| s.others)
    })
    .await
    .unwrap_or(false)
}

pub async fn launch_desktop_app_zh(
    status: OiOiDesktopAppStatus,
    force_restart: bool,
) -> Result<OiOiDesktopLaunchResult, String> {
    let _guard = launch_lock().lock().await;
    let app_name = status
        .app_name
        .clone()
        .unwrap_or_else(|| "ChatGPT".to_string());
    let app_key = status
        .launch_target
        .clone()
        .or_else(|| status.path.clone())
        .unwrap_or_else(|| app_name.clone());

    let current_revision = tokio::task::spawn_blocking(current_codex_desktop_config_revision)
        .await
        .unwrap_or_default();

    let stale_managed_revision = if force_restart {
        clear_managed_session().await;
        false
    } else {
        let (reused, stale_revision) =
            try_reuse_managed_session(&status, &app_name, &app_key, &current_revision).await;
        if let Some(result) = reused {
            return Ok(result);
        }
        stale_revision
    };

    let status_scan = status.clone();
    let running_pids = tokio::task::spawn_blocking(move || list_running_main_pids(&status_scan))
        .await
        .map_err(|e| format!("检查客户端进程失败: {e}"))?;

    if !running_pids.is_empty() {
        if !force_restart {
            let detail = if stale_managed_revision
                || is_catalog_stale_blocking().await
                || is_desktop_config_revision_stale_blocking().await
            {
                Some(STALE_MODEL_CONFIG_RESTART_MESSAGE_ZH.to_string())
            } else {
                None
            };
            return Ok(OiOiDesktopLaunchResult {
                app_name,
                outcome: OiOiDesktopLaunchOutcome::AlreadyRunningNeedsRestart,
                zh_enabled: false,
                locale_confirmed: false,
                cjk_control_count: 0,
                detail,
            });
        }
        let status_stop = status.clone();
        tokio::task::spawn_blocking(move || terminate_running_desktop_app(&status_stop))
            .await
            .map_err(|e| format!("关闭客户端进程失败: {e}"))??;
        tokio::time::sleep(Duration::from_millis(400)).await;
    }

    let port = reserve_loopback_port()?;
    let status_launch = status.clone();
    tokio::task::spawn_blocking(move || {
        spawn_desktop_with_args(&status_launch, port)?;
        crate::services::provider::codex_client_catalog::acknowledge(
            &crate::live::engine::DeviceStore::for_device(),
        );
        acknowledge_codex_desktop_config_revision();
        Ok::<(), String>(())
    })
    .await
    .map_err(|e| format!("启动客户端任务失败: {e}"))??;

    let ws_url = wait_for_cdp_ws_url(port, CDP_DISCOVERY_TIMEOUT).await?;
    let ws = LoopbackWs::connect(&ws_url, port).await?;
    let mut cdp = CdpClient::new(ws);
    let mut injected = HashSet::new();
    let app_sid = attach_and_inject_current_targets(&mut cdp, &mut injected).await?;

    let (locale_confirmed, verify_payload) = match app_sid {
        Some(ref sid) => {
            apply_locale_override(&mut cdp, sid).await;
            verify_with_optional_reload(&mut cdp, sid).await
        }
        None => (false, None),
    };
    let cjk_control_count = verify_payload.as_ref().map_or(0, |p| p.cjk_count);
    let detail = if locale_confirmed {
        None
    } else {
        Some("已开启本机调试注入，但界面中文仍待确认".to_string())
    };

    let (cancel_tx, cancel_rx) = watch::channel(false);
    {
        let mut store = managed_session_store().lock().await;
        if let Some(prev) = store.take() {
            let _ = prev.cancel_tx.send(true);
        }
        *store = Some(ManagedSession {
            port,
            app_key,
            codex_revision: current_revision,
            cancel_tx,
        });
    }
    spawn_cdp_watcher(port, cdp.ws, cdp.next_id, cancel_rx);

    Ok(OiOiDesktopLaunchResult {
        app_name,
        outcome: if locale_confirmed {
            OiOiDesktopLaunchOutcome::LaunchedZhVerified
        } else {
            OiOiDesktopLaunchOutcome::LaunchedZhPending
        },
        zh_enabled: true,
        locale_confirmed,
        cjk_control_count,
        detail,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpListener;

    async fn read_http_req(stream: &mut TcpStream) -> String {
        let mut buf = Vec::new();
        let mut tmp = [0u8; 512];
        loop {
            let n = stream.read(&mut tmp).await.expect("read server");
            assert!(n > 0, "unexpected eof during handshake");
            buf.extend_from_slice(&tmp[..n]);
            if buf.windows(4).any(|w| w == b"\r\n\r\n") {
                return String::from_utf8(buf).expect("utf8 req");
            }
        }
    }

    async fn write_server_frame(stream: &mut TcpStream, fin: bool, opcode: u8, payload: &[u8]) {
        let mut frame = Vec::new();
        frame.push((if fin { 0x80 } else { 0 }) | (opcode & 0x0F));
        let len = payload.len();
        if len < 126 {
            frame.push(len as u8);
        } else if len <= u16::MAX as usize {
            frame.push(126);
            frame.extend_from_slice(&(len as u16).to_be_bytes());
        } else {
            frame.push(127);
            frame.extend_from_slice(&(len as u64).to_be_bytes());
        }
        frame.extend_from_slice(payload);
        stream.write_all(&frame).await.expect("write frame");
    }

    async fn read_client_frame(stream: &mut TcpStream) -> (u8, Vec<u8>) {
        let mut hdr = [0u8; 2];
        stream.read_exact(&mut hdr).await.expect("read hdr");
        let opcode = hdr[0] & 0x0F;
        let masked = (hdr[1] & 0x80) != 0;
        assert!(masked, "RFC 6455 client frame MUST be masked");
        let len_code = hdr[1] & 0x7F;
        let len = match len_code {
            0..=125 => len_code as usize,
            126 => {
                let mut b = [0u8; 2];
                stream.read_exact(&mut b).await.expect("read len16");
                u16::from_be_bytes(b) as usize
            }
            _ => {
                let mut b = [0u8; 8];
                stream.read_exact(&mut b).await.expect("read len64");
                u64::from_be_bytes(b) as usize
            }
        };
        let mut mk = [0u8; 4];
        stream.read_exact(&mut mk).await.expect("read mask");
        let mut payload = vec![0u8; len];
        if len > 0 {
            stream.read_exact(&mut payload).await.expect("read payload");
        }
        for (i, b) in payload.iter_mut().enumerate() {
            *b ^= mk[i & 3];
        }
        (opcode, payload)
    }

    #[test]
    fn target_url_whitelist_allows_only_blank_and_app_protocol() {
        assert!(is_eligible_target_url(""));
        assert!(is_eligible_target_url("about:blank"));
        assert!(is_eligible_target_url("app://-/index.html"));
        assert!(is_eligible_target_url("app://-/settings"));
        assert!(!is_eligible_target_url("https://chatgpt.com/"));
        assert!(!is_eligible_target_url("https://auth.openai.com/login"));
        assert!(!is_eligible_target_url("http://127.0.0.1:8080/"));
        assert!(!is_eligible_target_url(
            "devtools://devtools/bundled/inspector.html"
        ));
    }

    #[test]
    fn verification_classifier_requires_clean_zh_signals() {
        assert!(classify_verification_result("zh-CN", 2, 0));
        assert!(classify_verification_result("zh-CN", 1, 0));
        assert!(classify_verification_result("en", 3, 0));
        assert!(!classify_verification_result("zh-CN", 0, 0));
        assert!(!classify_verification_result("en", 1, 0));
        assert!(!classify_verification_result("zh-CN", 5, 1));
    }

    #[test]
    fn validates_loopback_ws_urls_strictly() {
        assert_eq!(
            validate_loopback_ws_url("ws://127.0.0.1:9222/devtools/browser/abc", 9222).unwrap(),
            "/devtools/browser/abc"
        );
        assert!(
            validate_loopback_ws_url("wss://127.0.0.1:9222/devtools/browser/abc", 9222).is_err()
        );
        assert!(
            validate_loopback_ws_url("ws://localhost:9222/devtools/browser/abc", 9222).is_err()
        );
        assert!(
            validate_loopback_ws_url("ws://192.168.1.10:9222/devtools/browser/abc", 9222).is_err()
        );
        assert!(
            validate_loopback_ws_url("ws://127.0.0.1:9333/devtools/browser/abc", 9222).is_err()
        );
    }

    #[test]
    fn macos_main_pid_parser_excludes_crashpad_and_bundled_codex_cli() {
        let ps = "\
  101 /Applications/OiOi-Codex.app/Contents/MacOS/oioi-codex\n\
  202 /Applications/ChatGPT.app/Contents/Frameworks/Codex Framework.framework/Versions/158.0.8127.89/Helpers/browser_crashpad_handler --monitor-self\n\
  303 /Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex app-server\n\
  404 /Applications/ChatGPT.app/Contents/MacOS/ChatGPT\n\
  505 /Applications/Codex.app/Contents/MacOS/Codex --remote-debugging-port=9229\n";
        let expected = vec![
            "/Applications/ChatGPT.app/Contents/MacOS/ChatGPT".to_string(),
            "/Applications/Codex.app/Contents/MacOS/Codex".to_string(),
        ];
        assert_eq!(parse_macos_main_pids(ps, &expected), vec![404, 505]);
    }

    #[test]
    fn windows_main_pid_parser_excludes_resources_codex_cli_and_parses_single_or_array() {
        let array_json = r#"[
            {"ProcessId":111,"Name":"codex.exe","ExecutablePath":"C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1\\app\\resources\\codex.exe"},
            {"ProcessId":222,"Name":"Codex.exe","ExecutablePath":"C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1\\app\\Codex.exe"},
            {"ProcessId":333,"Name":"codex.exe","ExecutablePath":"C:\\Users\\alice\\.cargo\\bin\\codex.exe"},
            {"ProcessId":555,"Name":"Codex.exe","ExecutablePath":"C:\\Program Files\\WindowsApps\\OpenAI.CodexPrimaryRuntime.v26-1213-1200-0_26.1213.1200.0_x64__3k8sg7r9htsxt\\app\\Codex.exe"}
        ]"#;
        assert_eq!(
            parse_windows_main_pids_json(
                array_json,
                Some("C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1"),
                None,
            ),
            vec![222]
        );

        let single_json = r#"{"ProcessId":444,"Name":"ChatGPT.exe","ExecutablePath":"C:\\Users\\alice\\AppData\\Local\\Programs\\ChatGPT\\ChatGPT.exe"}"#;
        assert_eq!(
            parse_windows_main_pids_json(
                single_json,
                None,
                Some("C:\\Users\\alice\\AppData\\Local\\Programs\\ChatGPT\\ChatGPT.exe")
            ),
            vec![444]
        );
        assert!(parse_windows_main_pids_json("null", None, None).is_empty());
    }

    #[test]
    fn windows_msix_aumid_resolves_from_manifest_or_falls_back() {
        let dir = tempfile::tempdir().expect("tempdir");
        let manifest = r#"<Package>
          <Identity Name="OpenAI.Codex" Version="26.1120.0.0" />
          <Applications>
            <Application Id="OpenAICodexApp" Executable="app\Codex.exe" EntryPoint="Windows.FullTrustApplication" />
          </Applications>
        </Package>"#;
        std::fs::write(dir.path().join("AppxManifest.xml"), manifest).expect("write manifest");

        assert_eq!(
            resolve_windows_msix_aumid(
                Some(dir.path()),
                "shell:AppsFolder\\OpenAI.Codex_2p2nqsd0c76g0!App"
            ),
            Some("OpenAI.Codex_2p2nqsd0c76g0!OpenAICodexApp".to_string())
        );

        let missing = dir.path().join("missing");
        assert_eq!(
            resolve_windows_msix_aumid(
                Some(&missing),
                "shell:AppsFolder\\OpenAI.Codex_2p2nqsd0c76g0!App"
            ),
            Some("OpenAI.Codex_2p2nqsd0c76g0!App".to_string())
        );
        assert_eq!(
            resolve_windows_msix_aumid(None, "C:\\Program Files\\Codex.exe"),
            None
        );
    }

    #[test]
    fn windows_msix_activation_error_formats_pending_removal_and_in_use_codes() {
        let pending = format_windows_msix_activation_error(
            "Codex",
            "执行部署 Register 操作失败 (0x80073D3C)",
        );
        assert!(pending.contains("0x80073D3C"));
        assert!(pending.contains("重启电脑"));

        let in_use = format_windows_msix_activation_error("Codex", "package busy (0x80073d02)");
        assert!(in_use.contains("0x80073D02"));
        assert!(in_use.contains("占用"));

        let other = format_windows_msix_activation_error("Codex", "access denied");
        assert_eq!(other, "以调试参数启动 Codex 失败: access denied");
    }

    #[tokio::test]
    async fn loopback_ws_handles_handshake_masking_ping_pong_and_fragmentation() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let port = listener.local_addr().expect("addr").port();

        let server = tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.expect("accept");
            let req = read_http_req(&mut sock).await;
            let key_line = req
                .lines()
                .find(|l| l.to_ascii_lowercase().starts_with("sec-websocket-key:"))
                .expect("sec-websocket-key header");
            let sec_key = key_line.split_once(':').unwrap().1.trim();
            let accept = compute_websocket_accept(sec_key);
            let resp = format!(
                "HTTP/1.1 101 Switching Protocols\r\n\
                 Upgrade: websocket\r\n\
                 Connection: Upgrade\r\n\
                 Sec-WebSocket-Accept: {accept}\r\n\r\n"
            );
            sock.write_all(resp.as_bytes()).await.expect("write 101");

            // Expect masked text message from client
            let (op, payload) = read_client_frame(&mut sock).await;
            assert_eq!(op, 0x1);
            assert_eq!(String::from_utf8(payload).unwrap(), "hello-cdp");

            // Send Ping first, verify client replies masked Pong
            write_server_frame(&mut sock, true, 0x9, b"hb").await;
            let (pong_op, pong_payload) = read_client_frame(&mut sock).await;
            assert_eq!(pong_op, 0xA);
            assert_eq!(pong_payload, b"hb");

            // Send fragmented text message
            write_server_frame(&mut sock, false, 0x1, b"{\"ok\":").await;
            write_server_frame(&mut sock, true, 0x0, b"true}").await;
            write_server_frame(&mut sock, true, 0x8, b"").await;
        });

        let ws_url = format!("ws://127.0.0.1:{port}/devtools/browser/test");
        let mut client = LoopbackWs::connect(&ws_url, port)
            .await
            .expect("connect ws");
        client.send_text("hello-cdp").await.expect("send text");
        let msg = client
            .recv_text(Duration::from_secs(3))
            .await
            .expect("recv fragmented json");
        assert_eq!(msg, "{\"ok\":true}");

        // Next read sees Close frame
        assert!(client.recv_text(Duration::from_secs(2)).await.is_err());
        server.await.expect("server join");
    }

    #[tokio::test]
    async fn loopback_ws_rejects_bad_accept_header() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let port = listener.local_addr().expect("addr").port();

        let server = tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.expect("accept");
            let _ = read_http_req(&mut sock).await;
            let resp = "HTTP/1.1 101 Switching Protocols\r\n\
                        Upgrade: websocket\r\n\
                        Connection: Upgrade\r\n\
                        Sec-WebSocket-Accept: invalid-accept\r\n\r\n";
            sock.write_all(resp.as_bytes()).await.expect("write 101");
        });

        let ws_url = format!("ws://127.0.0.1:{port}/devtools/browser/test");
        let err = LoopbackWs::connect(&ws_url, port)
            .await
            .err()
            .expect("must reject invalid accept");
        assert!(err.contains("Sec-WebSocket-Accept"), "{err}");
        server.await.expect("server join");
    }

    #[test]
    fn managed_session_reuse_rejects_force_restart_and_config_revision_change() {
        assert!(should_reuse_managed_session(
            false, "ChatGPT", "ChatGPT", "rev-1", "rev-1"
        ));
        assert!(!should_reuse_managed_session(
            true, "ChatGPT", "ChatGPT", "rev-1", "rev-1"
        ));
        assert!(!should_reuse_managed_session(
            false, "ChatGPT", "ChatGPT", "rev-1", "rev-2"
        ));
        assert!(!should_reuse_managed_session(
            false, "ChatGPT", "Codex", "rev-1", "rev-1"
        ));
    }

    #[test]
    fn codex_config_launch_fingerprint_changes_on_model_or_catalog_revision_change() {
        let base_cfg = r#"
model = "gpt-6.3-astra"
model_provider = "custom"
model_catalog_json = "/tmp/oioi-codex-model-catalog.json"
"#;
        let same_with_comment = r#"
# unrelated comment
model = "gpt-6.3-astra"
model_provider = "custom"
model_catalog_json = "/tmp/oioi-codex-model-catalog.json"

"#;
        let changed_model = r#"
model = "gemini-helium"
model_provider = "custom"
model_catalog_json = "/tmp/oioi-codex-model-catalog.json"
"#;
        let changed_provider = r#"
model = "gpt-6.3-astra"
model_provider = "openai"
model_catalog_json = "/tmp/oioi-codex-model-catalog.json"
"#;

        let mirror_direct = r#"
model = "gpt-6.3-astra"
model_provider = "custom"
model_catalog_json = "/tmp/oioi-codex-model-catalog.json"

[model_providers.custom]
base_url = "https://api.oioibot.com/v1"
"#;
        let mirror_routed = r#"
model = "gpt-6.3-astra"
model_provider = "custom"
model_catalog_json = "/tmp/oioi-codex-model-catalog.json"

[model_providers.custom]
base_url = "http://127.0.0.1:15721/v1"
"#;
        let official_direct = r#"
model = "gpt-6.3-astra"
model_catalog_json = "/tmp/oioi-codex-model-catalog.json"
"#;

        let f_base = codex_config_launch_fingerprint("cat-1", base_cfg);
        let f_comment = codex_config_launch_fingerprint("cat-1", same_with_comment);
        let f_cat = codex_config_launch_fingerprint("cat-2", base_cfg);
        let f_model = codex_config_launch_fingerprint("cat-1", changed_model);
        let f_provider = codex_config_launch_fingerprint("cat-1", changed_provider);
        let f_mirror_direct = codex_config_launch_fingerprint("cat-1", mirror_direct);
        let f_mirror_routed = codex_config_launch_fingerprint("cat-1", mirror_routed);
        let f_official_direct = codex_config_launch_fingerprint("cat-1", official_direct);

        assert_eq!(f_base, f_comment);
        assert_ne!(f_base, f_cat);
        assert_ne!(f_base, f_model);
        assert_ne!(f_base, f_provider);
        assert_ne!(f_mirror_direct, f_mirror_routed);
        assert_ne!(f_mirror_direct, f_official_direct);
        assert_ne!(f_mirror_routed, f_official_direct);
    }

    #[test]
    #[serial_test::serial]
    fn desktop_config_revision_seed_detects_change_and_clears_after_ack() {
        struct HomeGuard {
            dir: tempfile::TempDir,
            saved: Vec<(&'static str, Option<std::ffi::OsString>)>,
        }
        impl HomeGuard {
            fn new() -> Self {
                let dir = tempfile::TempDir::new().expect("temp home");
                let saved = ["HOME", "USERPROFILE", "CC_SWITCH_TEST_HOME"]
                    .into_iter()
                    .map(|key| {
                        let old = std::env::var_os(key);
                        std::env::set_var(key, dir.path());
                        (key, old)
                    })
                    .collect();
                crate::settings::reload_settings().expect("reload settings");
                Self { dir, saved }
            }
        }
        impl Drop for HomeGuard {
            fn drop(&mut self) {
                for (key, old) in self.saved.drain(..) {
                    match old {
                        Some(value) => std::env::set_var(key, value),
                        None => std::env::remove_var(key),
                    }
                }
                let _ = crate::settings::reload_settings();
            }
        }

        let guard = HomeGuard::new();
        let codex_dir = guard.dir.path().join(".codex");
        std::fs::create_dir_all(&codex_dir).expect("mkdir .codex");
        let cfg_path = codex_dir.join("config.toml");
        std::fs::write(
            &cfg_path,
            "model = \"gpt-6.3-astra\"\nmodel_provider = \"custom\"\n[model_providers.custom]\nbase_url = \"https://api.oioibot.com/v1\"\n",
        )
        .expect("write initial config");

        let store = crate::live::engine::DeviceStore::at(guard.dir.path().join(".oioi-codex"));
        assert!(!is_codex_desktop_config_revision_stale_in(&store));

        seed_codex_desktop_config_revision_if_missing_in(&store);
        assert!(!is_codex_desktop_config_revision_stale_in(&store));

        // 切到官方模式后，修订号应被判为过期；再次 seed 不能覆盖既有基线。
        std::fs::write(&cfg_path, "model = \"gpt-6.3-astra\"\n").expect("write official config");
        seed_codex_desktop_config_revision_if_missing_in(&store);
        assert!(is_codex_desktop_config_revision_stale_in(&store));

        // 重启确认后应恢复为最新状态。
        acknowledge_codex_desktop_config_revision_in(&store);
        assert!(!is_codex_desktop_config_revision_stale_in(&store));
    }
}
