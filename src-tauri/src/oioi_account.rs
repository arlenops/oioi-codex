use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::Mutex;
use toml_edit::{value as toml_value, DocumentMut, Item, Table};
use url::{Host, Url};
use uuid::Uuid;

use crate::app_config::AppType;
use crate::config::{get_app_config_dir, read_json_file, write_json_file_private};
use crate::provider::Provider;
use crate::services::ProviderService;
use crate::store::AppState;

pub const DEFAULT_OIOI_ORIGIN: &str = "https://oioiart.com";
const DEFAULT_OIOI_HOME_ORIGIN: &str = "https://oioibot.com";
const DEFAULT_NEWAPI_SITE_ORIGIN: &str = "https://api.oioibot.com";
const OFFICIAL_OIOI_HOSTS: &[&str] = &["oioiart.com", "www.oioiart.com"];
const DEV_OIOI_HOSTS: &[&str] = &["oioiai.net", "www.oioiai.net"];
pub const OIOI_CLIENT_ID: &str = "oioi-codex";
pub const OIOI_MANAGED_PROVIDER_ID: &str = "oioi-managed";
pub const OIOI_MANAGED_PROVIDER_NAME: &str = "OiOi Codex";
pub const EMAIL_VERIFICATION_REQUIRED_PREFIX: &str = "EMAIL_VERIFICATION_REQUIRED:";
pub const DESKTOP_APP_NOT_INSTALLED_PREFIX: &str = "DESKTOP_APP_NOT_INSTALLED:";
pub const DESKTOP_ZH_UNLOCK_REQUIRED_PREFIX: &str = "DESKTOP_ZH_UNLOCK_REQUIRED:";
pub const OIOI_LOGIN_CANCELLED_CODE: &str = "OIOI_LOGIN_CANCELLED";
pub const OIOI_OAUTH_LOGIN_WINDOW_LABEL: &str = "oioi-oauth-login";
pub const OIOI_PAYMENT_WINDOW_LABEL: &str = "oioi-payment-checkout";
pub const DESKTOP_INSTALLER_PROGRESS_EVENT: &str = "oioi-desktop-installer-progress";
const OIOI_OAUTH_LOGIN_WINDOW_WIDTH: f64 = 500.0;
const OIOI_OAUTH_LOGIN_WINDOW_HEIGHT: f64 = 680.0;
const OIOI_OAUTH_LOGIN_WINDOW_MIN_WIDTH: f64 = 420.0;
const OIOI_OAUTH_LOGIN_WINDOW_MIN_HEIGHT: f64 = 560.0;
const OIOI_PAYMENT_WINDOW_WIDTH: f64 = 520.0;
const OIOI_PAYMENT_WINDOW_HEIGHT: f64 = 680.0;
const OIOI_PAYMENT_WINDOW_MIN_WIDTH: f64 = 420.0;
const OIOI_PAYMENT_WINDOW_MIN_HEIGHT: f64 = 560.0;
const OAUTH_LOGIN_LOCKDOWN_INIT_SCRIPT: &str = r#"
(function () {
  document.addEventListener('contextmenu', function (e) {
    e.preventDefault();
  }, true);
  document.addEventListener('keydown', function (e) {
    var key = (e.key || '').toUpperCase();
    var mod = e.ctrlKey || e.metaKey;
    if (key === 'F12') {
      e.preventDefault();
      e.stopPropagation();
      return false;
    }
    if (mod && e.shiftKey && (key === 'I' || key === 'J' || key === 'C')) {
      e.preventDefault();
      e.stopPropagation();
      return false;
    }
    if (mod && !e.shiftKey && key === 'U') {
      e.preventDefault();
      e.stopPropagation();
      return false;
    }
  }, true);
})();
"#;
const DESKTOP_ZH_FEATURE_CODE: &str = "desktop_zh_launch";
const DEFAULT_DESKTOP_ZH_PRICE_FEN: i64 = 500;
const DESKTOP_ZH_ENTITLEMENT_SIG_DOMAIN: &str = "oioi-codex:desktop_zh_entitlement:v1";
const DEFAULT_R2_PUBLIC_BASE: &str = "https://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev";
const CHATGPT_OFFICIAL_DOWNLOAD_URL: &str = "https://chatgpt.com/download";
const MIN_DESKTOP_INSTALLER_BYTES: u64 = 10 * 1024 * 1024;
const MAX_DESKTOP_INSTALLER_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const ALLOWED_PORTAL_TICKET_CATEGORIES: &[&str] = &["agent", "billing", "api", "canvas", "other"];
const PORTAL_TICKET_MIN_CHARS: usize = 5;
const PORTAL_TICKET_MAX_CHARS: usize = 2000;
const OIOI_SESSION_FILENAME: &str = "oioi_session.json";
const LOGIN_CALLBACK_TIMEOUT_SECS: u64 = 180;
const LOOPBACK_READ_TIMEOUT_SECS: u64 = 5;
const MAX_OIOI_RESPONSE_BYTES: usize = 4 * 1024 * 1024;

static OIOI_SESSION_LOCK: std::sync::LazyLock<Mutex<()>> =
    std::sync::LazyLock::new(|| Mutex::new(()));
static DESKTOP_INSTALLER_DOWNLOADING: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

struct PendingLoginControl {
    id: u64,
    auth_url: String,
    origin: String,
    callback_port: u16,
    cancel_tx: Option<tokio::sync::oneshot::Sender<()>>,
}

static NEXT_LOGIN_ATTEMPT_ID: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
static PENDING_LOGIN_CONTROL: std::sync::LazyLock<std::sync::Mutex<Option<PendingLoginControl>>> =
    std::sync::LazyLock::new(|| std::sync::Mutex::new(None));

struct PendingLoginGuard {
    id: u64,
    app: AppHandle,
}

impl Drop for PendingLoginGuard {
    fn drop(&mut self) {
        let cleared = {
            let mut slot = PENDING_LOGIN_CONTROL
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            if slot.as_ref().is_some_and(|c| c.id == self.id) {
                *slot = None;
                true
            } else {
                false
            }
        };
        if cleared {
            close_oauth_login_window(&self.app, true);
        }
    }
}

fn oauth_login_window_title() -> String {
    format!("{} 账号登录", crate::edition::APP_DISPLAY_NAME)
}

fn is_allowed_oauth_login_origin(url: &Url, expected: &Url) -> bool {
    if url.scheme() != expected.scheme()
        || url.port_or_known_default() != expected.port_or_known_default()
    {
        return false;
    }
    let Some(host) = url.host_str().map(str::to_ascii_lowercase) else {
        return false;
    };
    let Some(expected_host) = expected.host_str().map(str::to_ascii_lowercase) else {
        return false;
    };
    if host == expected_host {
        return true;
    }
    (OFFICIAL_OIOI_HOSTS.contains(&host.as_str())
        && OFFICIAL_OIOI_HOSTS.contains(&expected_host.as_str()))
        || (DEV_OIOI_HOSTS.contains(&host.as_str())
            && DEV_OIOI_HOSTS.contains(&expected_host.as_str()))
}

fn is_allowed_oauth_login_path(path: &str) -> bool {
    let normalized = path.trim_end_matches('/');
    let normalized = if normalized.is_empty() {
        "/"
    } else {
        normalized
    };
    normalized == "/oauth/authorize"
        || normalized.starts_with("/oauth/")
        || normalized == "/sso/login"
        || normalized.starts_with("/sso/")
        || normalized == "/auth"
        || normalized.starts_with("/auth/")
        || normalized.starts_with("/api/auth/")
}

fn is_allowed_oauth_login_navigation(url: &Url, expected_origin: &str, callback_port: u16) -> bool {
    if url.as_str() == "about:blank" {
        return true;
    }
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    if url.scheme() == "http"
        && url.host_str() == Some("127.0.0.1")
        && url.port() == Some(callback_port)
        && url.path() == "/callback"
    {
        return true;
    }
    let Ok(expected) = Url::parse(expected_origin) else {
        return false;
    };
    is_allowed_oauth_login_origin(url, &expected) && is_allowed_oauth_login_path(url.path())
}

fn focus_main_window_if_visible(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        if main.is_visible().unwrap_or(false) {
            let _ = main.unminimize();
            let _ = main.set_focus();
        }
    }
}

fn close_oauth_login_window(app: &AppHandle, focus_main: bool) {
    if let Some(window) = app.get_webview_window(OIOI_OAUTH_LOGIN_WINDOW_LABEL) {
        let _ = window.destroy();
    }
    if focus_main {
        focus_main_window_if_visible(app);
    }
}

fn cancel_pending_login_for_attempt(attempt_id: u64) -> bool {
    let prev = {
        let mut slot = PENDING_LOGIN_CONTROL
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if slot.as_ref().is_some_and(|c| c.id == attempt_id) {
            slot.take()
        } else {
            None
        }
    };
    if let Some(mut control) = prev {
        if let Some(tx) = control.cancel_tx.take() {
            return tx.send(()).is_ok();
        }
    }
    false
}

async fn open_oauth_login_window(
    app: &AppHandle,
    attempt_id: u64,
    auth_url: &Url,
    expected_origin: &str,
    callback_port: u16,
) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window(OIOI_OAUTH_LOGIN_WINDOW_LABEL) {
        let _ = existing.destroy();
        for _ in 0..20 {
            if app
                .get_webview_window(OIOI_OAUTH_LOGIN_WINDOW_LABEL)
                .is_none()
            {
                break;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    }

    let allowed_origin = expected_origin.to_string();
    let app_handle_for_event = app.clone();
    let window = WebviewWindowBuilder::new(
        app,
        OIOI_OAUTH_LOGIN_WINDOW_LABEL,
        WebviewUrl::External(auth_url.clone()),
    )
    .title(oauth_login_window_title())
    .inner_size(
        OIOI_OAUTH_LOGIN_WINDOW_WIDTH,
        OIOI_OAUTH_LOGIN_WINDOW_HEIGHT,
    )
    .min_inner_size(
        OIOI_OAUTH_LOGIN_WINDOW_MIN_WIDTH,
        OIOI_OAUTH_LOGIN_WINDOW_MIN_HEIGHT,
    )
    .center()
    .resizable(true)
    .maximizable(false)
    .minimizable(false)
    .focused(true)
    .incognito(true)
    .devtools(false)
    .initialization_script(OAUTH_LOGIN_LOCKDOWN_INIT_SCRIPT)
    .on_navigation(move |url| {
        let allowed = is_allowed_oauth_login_navigation(url, &allowed_origin, callback_port);
        if !allowed {
            log::warn!("已拦截内置登录窗口越界跳转: {}", url);
        }
        allowed
    })
    .on_new_window(|url, _features| {
        log::warn!("已拦截内置登录窗口弹窗请求: {}", url);
        tauri::webview::NewWindowResponse::Deny
    })
    .build()
    .map_err(|e| format!("创建内置登录窗口失败: {e}"))?;

    window.on_window_event(move |event| {
        if matches!(
            event,
            tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed
        ) && cancel_pending_login_for_attempt(attempt_id)
        {
            focus_main_window_if_visible(&app_handle_for_event);
        }
    });

    let _ = window.show();
    let _ = window.set_focus();
    Ok(())
}

pub fn cancel_pending_login(app: &AppHandle) -> bool {
    let prev = {
        let mut slot = PENDING_LOGIN_CONTROL
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        slot.take()
    };
    close_oauth_login_window(app, true);
    if let Some(mut control) = prev {
        if let Some(tx) = control.cancel_tx.take() {
            return tx.send(()).is_ok();
        }
    }
    false
}

pub async fn reopen_pending_login(app: &AppHandle) -> Result<bool, String> {
    if let Some(window) = app.get_webview_window(OIOI_OAUTH_LOGIN_WINDOW_LABEL) {
        let _ = window.unminimize();
        window
            .show()
            .map_err(|e| format!("显示内置登录窗口失败: {e}"))?;
        let _ = window.set_focus();
        return Ok(true);
    }

    let pending = {
        let slot = PENDING_LOGIN_CONTROL
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        slot.as_ref()
            .map(|c| (c.id, c.auth_url.clone(), c.origin.clone(), c.callback_port))
    };
    let Some((attempt_id, auth_url_raw, origin, callback_port)) = pending else {
        return Ok(false);
    };
    let auth_url = Url::parse(&auth_url_raw).map_err(|e| format!("解析登录地址失败: {e}"))?;
    open_oauth_login_window(app, attempt_id, &auth_url, &origin, callback_port).await?;
    Ok(true)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiUserSummary {
    pub id: u64,
    pub username: String,
    #[serde(default)]
    pub display_name: String,
    #[serde(default)]
    pub avatar: Option<String>,
    #[serde(default)]
    pub role: String,
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub email_verified: bool,
}

fn default_desktop_zh_feature_code() -> String {
    DESKTOP_ZH_FEATURE_CODE.to_string()
}

fn default_desktop_zh_price_fen() -> i64 {
    DEFAULT_DESKTOP_ZH_PRICE_FEN
}

fn default_desktop_zh_price() -> String {
    "5.00".to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiDesktopZhEntitlement {
    #[serde(default = "default_desktop_zh_feature_code")]
    pub feature_code: String,
    #[serde(default)]
    pub paywall_enabled: bool,
    #[serde(default)]
    pub unlocked: bool,
    #[serde(default)]
    pub unlocked_at: Option<String>,
    #[serde(default)]
    pub source: String,
    #[serde(default = "default_desktop_zh_price_fen")]
    pub price_fen: i64,
    #[serde(default = "default_desktop_zh_price")]
    pub price: String,
    #[serde(default)]
    pub payment_available: bool,
    #[serde(default)]
    pub payment_unavailable_reason: String,
}

impl OiOiDesktopZhEntitlement {
    pub fn default_locked() -> Self {
        Self {
            feature_code: DESKTOP_ZH_FEATURE_CODE.to_string(),
            paywall_enabled: true,
            unlocked: false,
            unlocked_at: None,
            source: String::new(),
            price_fen: DEFAULT_DESKTOP_ZH_PRICE_FEN,
            price: default_desktop_zh_price(),
            payment_available: false,
            payment_unavailable_reason: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiSession {
    pub origin: String,
    pub access_token: String,
    pub refresh_token: String,
    pub expires_at: i64,
    pub user: OiOiUserSummary,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub desktop_zh_entitlement: Option<OiOiDesktopZhEntitlement>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub desktop_zh_entitlement_sig: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiSessionView {
    pub authenticated: bool,
    pub origin: String,
    pub user: Option<OiOiUserSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiAccountSummary {
    #[serde(default)]
    pub id: u64,
    #[serde(default)]
    pub oioi_user_id: u64,
    #[serde(default)]
    pub newapi_user_id: i64,
    #[serde(default)]
    pub newapi_username: String,
    #[serde(default)]
    pub current_group: String,
    #[serde(default)]
    pub active_token_id: i64,
    #[serde(default)]
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiBalanceSummary {
    pub remaining_usd: f64,
    pub used_usd: f64,
    pub total_usd: f64,
    pub quota_units: i64,
    pub used_quota_units: i64,
    pub quota_per_unit: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiActiveSubscriptionItem {
    #[serde(default)]
    pub id: i64,
    #[serde(default)]
    pub plan_id: i64,
    #[serde(default)]
    pub plan_title: String,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub unlimited_quota: bool,
    #[serde(default)]
    pub amount_total_units: i64,
    #[serde(default)]
    pub amount_used_units: i64,
    #[serde(default)]
    pub amount_remain_units: i64,
    #[serde(default)]
    pub total_usd: f64,
    #[serde(default)]
    pub used_usd: f64,
    #[serde(default)]
    pub remaining_usd: f64,
    #[serde(default)]
    pub start_time: i64,
    #[serde(default)]
    pub end_time: i64,
    #[serde(default)]
    pub last_reset_time: i64,
    #[serde(default)]
    pub next_reset_time: i64,
    #[serde(default)]
    pub duration_unit: String,
    #[serde(default)]
    pub duration_value: i64,
    #[serde(default)]
    pub quota_reset_period: String,
    #[serde(default)]
    pub quota_reset_custom_seconds: i64,
    #[serde(default)]
    pub display_total_quota_cents: i64,
    #[serde(default)]
    pub display_total_quota_usd: f64,
    #[serde(default)]
    pub weekly_quota_reset: Option<bool>,
    #[serde(default)]
    pub weekly_quota_cents: i64,
    #[serde(default)]
    pub weekly_quota_usd: f64,
    #[serde(default)]
    pub upgrade_group: String,
    #[serde(default)]
    pub allow_wallet_overflow: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiSubscriptionSummary {
    #[serde(default)]
    pub has_active: bool,
    #[serde(default)]
    pub active_count: usize,
    #[serde(default)]
    pub unavailable: bool,
    #[serde(default)]
    pub error: String,
    #[serde(default)]
    pub billing_preference: String,
    #[serde(default)]
    pub unlimited_quota: bool,
    #[serde(default)]
    pub total_usd: f64,
    #[serde(default)]
    pub used_usd: f64,
    #[serde(default)]
    pub remaining_usd: f64,
    #[serde(default)]
    pub total_quota_units: i64,
    #[serde(default)]
    pub used_quota_units: i64,
    #[serde(default)]
    pub remain_quota_units: i64,
    #[serde(default)]
    pub quota_per_unit: i64,
    #[serde(default)]
    pub primary_plan_title: String,
    #[serde(default)]
    pub primary_end_time: i64,
    #[serde(default)]
    pub next_reset_time: i64,
    #[serde(default)]
    pub active_subscriptions: Vec<OiOiActiveSubscriptionItem>,
    #[serde(default)]
    pub inactive_subscriptions: Vec<OiOiActiveSubscriptionItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiGroupOption {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub ratio: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OiOiBootstrapProviderPayload {
    site_url: String,
    base_url: String,
    api_key: String,
    default_model: String,
    models: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OiOiBootstrapResponse {
    user: OiOiUserSummary,
    account: OiOiAccountSummary,
    balance: OiOiBalanceSummary,
    #[serde(default)]
    subscription: Option<OiOiSubscriptionSummary>,
    groups: Vec<OiOiGroupOption>,
    #[serde(default)]
    unread_portal_count: i64,
    #[serde(default)]
    desktop_zh_entitlement: Option<OiOiDesktopZhEntitlement>,
    provider: OiOiBootstrapProviderPayload,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OiOiStatusResponse {
    account: OiOiAccountSummary,
    balance: OiOiBalanceSummary,
    #[serde(default)]
    subscription: Option<OiOiSubscriptionSummary>,
    groups: Vec<OiOiGroupOption>,
    #[serde(default)]
    unread_portal_count: i64,
    #[serde(default)]
    desktop_zh_entitlement: Option<OiOiDesktopZhEntitlement>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiSaveModelConfigRequest {
    pub default_model: String,
    #[serde(default)]
    pub catalog_models: Option<Vec<Value>>,
    #[serde(default)]
    pub enable_routing: bool,
    #[serde(default)]
    pub exit_routing: bool,
    #[serde(default)]
    pub preserve_active_provider: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiSaveModelConfigView {
    pub current_model: String,
    pub catalog_models: Vec<String>,
    pub mode: String,
    pub routing_auto_enabled: bool,
    pub routing_exited: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub routing_error: Option<String>,
    pub catalog_changed: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OiOiCodexPlanCategory {
    pub id: u64,
    #[serde(default)]
    pub code: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub badge: String,
    #[serde(default)]
    pub sort_order: i64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiCodexPlan {
    pub id: u64,
    pub code: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub plan_type: String,
    #[serde(default)]
    pub category_id: u64,
    #[serde(default)]
    pub category_code: String,
    #[serde(default)]
    pub category_name: String,
    #[serde(default)]
    pub quota_cents: i64,
    #[serde(default)]
    pub quota_usd: f64,
    pub amount_fen: i64,
    pub amount: String,
    #[serde(default)]
    pub badge: String,
    #[serde(default)]
    pub sort_order: i64,
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub newapi_plan_id: i64,
    #[serde(default)]
    pub unlimited_quota: bool,
    #[serde(default)]
    pub total_quota_units: i64,
    #[serde(default)]
    pub display_total_quota_cents: i64,
    #[serde(default)]
    pub display_total_quota_usd: f64,
    #[serde(default)]
    pub weekly_quota_reset: bool,
    #[serde(default)]
    pub weekly_quota_cents: i64,
    #[serde(default)]
    pub weekly_quota_usd: f64,
    #[serde(default)]
    pub duration_unit: String,
    #[serde(default)]
    pub duration_value: i64,
    #[serde(default)]
    pub custom_seconds: i64,
    #[serde(default)]
    pub quota_reset_period: String,
    #[serde(default)]
    pub quota_reset_custom_seconds: i64,
    #[serde(default)]
    pub upgrade_group: String,
    #[serde(default)]
    pub downgrade_group: String,
    #[serde(default)]
    pub allow_wallet_overflow: bool,
    #[serde(default)]
    pub max_purchase_per_user: i64,
    #[serde(default)]
    pub group_buy_enabled: bool,
    #[serde(default)]
    pub group_buy_discount_bps: i64,
    #[serde(default)]
    pub group_buy_size: i64,
    #[serde(default)]
    pub group_buy_amount_fen: i64,
    #[serde(default)]
    pub group_buy_amount: String,
    #[serde(default)]
    pub group_buy_expire_hours: i64,
    #[serde(default)]
    pub group_buy_refund_fee_bps: i64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiCodexPlansView {
    #[serde(default)]
    pub categories: Vec<OiOiCodexPlanCategory>,
    #[serde(default)]
    pub items: Vec<OiOiCodexPlan>,
    #[serde(default)]
    pub currency: String,
    #[serde(default)]
    pub available_pay_channels: Vec<String>,
    #[serde(default)]
    pub remote_synced: bool,
    #[serde(default)]
    pub payment_available: bool,
    #[serde(default)]
    pub payment_unavailable_reason: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiCodexOrderView {
    pub order_no: String,
    #[serde(default)]
    pub plan_id: u64,
    #[serde(default)]
    pub plan_code: String,
    #[serde(default)]
    pub plan_name: String,
    #[serde(default)]
    pub plan_type: String,
    #[serde(default)]
    pub quota_cents: i64,
    #[serde(default)]
    pub quota_usd: f64,
    #[serde(default)]
    pub quota_units: i64,
    #[serde(default)]
    pub unlimited_quota: bool,
    #[serde(default)]
    pub amount_fen: i64,
    #[serde(default)]
    pub amount: String,
    #[serde(default)]
    pub newapi_plan_id: i64,
    #[serde(default)]
    pub newapi_subscription_id: i64,
    #[serde(default)]
    pub duration_unit: String,
    #[serde(default)]
    pub duration_value: i64,
    #[serde(default)]
    pub custom_seconds: i64,
    #[serde(default)]
    pub quota_reset_period: String,
    #[serde(default)]
    pub quota_reset_custom_seconds: i64,
    #[serde(default)]
    pub display_total_quota_cents: i64,
    #[serde(default)]
    pub display_total_quota_usd: f64,
    #[serde(default)]
    pub weekly_quota_reset: Option<bool>,
    #[serde(default)]
    pub weekly_quota_cents: i64,
    #[serde(default)]
    pub weekly_quota_usd: f64,
    #[serde(default)]
    pub upgrade_group: String,
    #[serde(default)]
    pub subscription_end_at: i64,
    #[serde(default)]
    pub group_buy_id: Option<u64>,
    #[serde(default)]
    pub group_buy_no: String,
    #[serde(default)]
    pub group_buy_role: String,
    #[serde(default)]
    pub provider: String,
    #[serde(default)]
    pub pay_status: String,
    #[serde(default)]
    pub provider_trade_no: Option<String>,
    #[serde(default)]
    pub fulfill_status: String,
    #[serde(default)]
    pub fulfill_error: String,
    #[serde(default)]
    pub paid_at: Option<String>,
    #[serde(default)]
    pub fulfilled_at: Option<String>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub balance: Option<OiOiBalanceSummary>,
    #[serde(default)]
    pub subscription: Option<OiOiSubscriptionSummary>,
    #[serde(default)]
    pub desktop_zh_entitlement: Option<OiOiDesktopZhEntitlement>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiCreateOrderView {
    pub order_no: String,
    pub payment_url: String,
    #[serde(default)]
    pub checkout_mode: String,
    #[serde(default)]
    pub pay_channel: String,
    #[serde(default)]
    pub qr_code_url: String,
    #[serde(default)]
    pub pay_url: String,
    pub pay_status: String,
    pub fulfill_status: String,
    #[serde(default)]
    pub plan_id: u64,
    #[serde(default)]
    pub plan_code: String,
    #[serde(default)]
    pub plan_name: String,
    #[serde(default)]
    pub plan_type: String,
    #[serde(default)]
    pub newapi_plan_id: i64,
    #[serde(default)]
    pub quota_cents: i64,
    #[serde(default)]
    pub quota_usd: f64,
    #[serde(default)]
    pub unlimited_quota: bool,
    #[serde(default)]
    pub duration_unit: String,
    #[serde(default)]
    pub duration_value: i64,
    #[serde(default)]
    pub custom_seconds: i64,
    #[serde(default)]
    pub quota_reset_period: String,
    #[serde(default)]
    pub quota_reset_custom_seconds: i64,
    #[serde(default)]
    pub display_total_quota_cents: i64,
    #[serde(default)]
    pub display_total_quota_usd: f64,
    #[serde(default)]
    pub weekly_quota_reset: Option<bool>,
    #[serde(default)]
    pub weekly_quota_cents: i64,
    #[serde(default)]
    pub weekly_quota_usd: f64,
    #[serde(default)]
    pub upgrade_group: String,
    #[serde(default)]
    pub amount_fen: i64,
    #[serde(default)]
    pub amount: String,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiOrderPaySessionView {
    pub order_no: String,
    #[serde(default)]
    pub pay_status: String,
    #[serde(default)]
    pub fulfill_status: String,
    #[serde(default)]
    pub amount_fen: i64,
    #[serde(default)]
    pub amount: String,
    #[serde(default)]
    pub payment_url: String,
    #[serde(default)]
    pub checkout_mode: String,
    #[serde(default)]
    pub pay_channel: String,
    #[serde(default)]
    pub qr_code_url: String,
    #[serde(default)]
    pub pay_url: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiGroupBuyView {
    pub id: u64,
    pub group_no: String,
    #[serde(default)]
    pub plan_id: u64,
    #[serde(default)]
    pub plan_code: String,
    #[serde(default)]
    pub plan_name: String,
    #[serde(default)]
    pub newapi_plan_id: i64,
    #[serde(default)]
    pub original_amount_fen: i64,
    #[serde(default)]
    pub original_amount: String,
    #[serde(default)]
    pub group_amount_fen: i64,
    #[serde(default)]
    pub group_amount: String,
    #[serde(default)]
    pub discount_bps: i64,
    #[serde(default)]
    pub group_size: i64,
    #[serde(default)]
    pub expire_hours: i64,
    #[serde(default)]
    pub refund_fee_bps: i64,
    #[serde(default)]
    pub refund_fee_fen: i64,
    #[serde(default)]
    pub refund_fee_amount: String,
    #[serde(default)]
    pub refundable_amount_fen: i64,
    #[serde(default)]
    pub refundable_amount: String,
    #[serde(default)]
    pub leader_user_id: u64,
    #[serde(default)]
    pub leader_display_name: String,
    #[serde(default)]
    pub leader_order_no: String,
    #[serde(default)]
    pub leader_pay_status: String,
    #[serde(default)]
    pub leader_fulfill_status: String,
    #[serde(default)]
    pub leader_paid_at: Option<String>,
    #[serde(default)]
    pub invitee_user_id: Option<u64>,
    #[serde(default)]
    pub invitee_display_name: String,
    #[serde(default)]
    pub invitee_order_no: String,
    #[serde(default)]
    pub invitee_pay_status: String,
    #[serde(default)]
    pub invitee_fulfill_status: String,
    #[serde(default)]
    pub invitee_paid_at: Option<String>,
    #[serde(default)]
    pub invite_version: i64,
    #[serde(default)]
    pub my_role: String,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub expires_at: Option<String>,
    #[serde(default)]
    pub remaining_seconds: i64,
    #[serde(default)]
    pub completed_at: Option<String>,
    #[serde(default)]
    pub refund_status: String,
    #[serde(default)]
    pub refund_ticket_no: String,
    #[serde(default)]
    pub refunded_at: Option<String>,
    #[serde(default)]
    pub refund_admin_note: String,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiGroupBuyCheckoutView {
    pub group_buy: OiOiGroupBuyView,
    pub order: OiOiCodexOrderView,
    pub order_no: String,
    pub payment_url: String,
    #[serde(default)]
    pub checkout_mode: String,
    #[serde(default)]
    pub pay_channel: String,
    #[serde(default)]
    pub qr_code_url: String,
    #[serde(default)]
    pub pay_url: String,
    #[serde(default)]
    pub pay_status: String,
    #[serde(default)]
    pub fulfill_status: String,
    #[serde(default)]
    pub amount_fen: i64,
    #[serde(default)]
    pub amount: String,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiGroupBuyUserSummary {
    pub user_id: u64,
    #[serde(default)]
    pub display_name: String,
    #[serde(default)]
    pub masked_username: String,
    #[serde(default)]
    pub avatar_initial: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiGroupBuyInviteResult {
    pub group_buy: OiOiGroupBuyView,
    pub invitee: OiOiGroupBuyUserSummary,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiGroupBuyRefundTicketResult {
    pub group_buy: OiOiGroupBuyView,
    pub ticket: OiOiPortalTicket,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OiOiListGroupBuysResponse {
    #[serde(default)]
    items: Vec<OiOiGroupBuyView>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OiOiGetGroupBuyResponse {
    group_buy: OiOiGroupBuyView,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OiOiListOrdersResponse {
    #[serde(default)]
    items: Vec<OiOiCodexOrderView>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OiOiGetOrderResponse {
    order: OiOiCodexOrderView,
    #[serde(default)]
    balance: Option<OiOiBalanceSummary>,
    #[serde(default)]
    subscription: Option<OiOiSubscriptionSummary>,
    #[serde(default)]
    desktop_zh_entitlement: Option<OiOiDesktopZhEntitlement>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiRedemptionSummary {
    pub id: u64,
    #[serde(default)]
    pub code_masked: String,
    #[serde(default)]
    pub plan_id: u64,
    #[serde(default)]
    pub plan_name: String,
    #[serde(default)]
    pub plan_type: String,
    #[serde(default)]
    pub quota_usd: f64,
    #[serde(default)]
    pub unlimited_quota: bool,
    #[serde(default)]
    pub duration_unit: String,
    #[serde(default)]
    pub duration_value: i64,
    #[serde(default)]
    pub custom_seconds: i64,
    #[serde(default)]
    pub quota_reset_period: String,
    #[serde(default)]
    pub upgrade_group: String,
    #[serde(default)]
    pub subscription_end_at: i64,
    #[serde(default)]
    pub redeemed_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiRedemptionHistoryItem {
    pub id: u64,
    #[serde(default)]
    pub code_masked: String,
    #[serde(default)]
    pub plan_id: u64,
    #[serde(default)]
    pub plan_name: String,
    #[serde(default)]
    pub plan_type: String,
    #[serde(default)]
    pub quota_usd: f64,
    #[serde(default)]
    pub unlimited_quota: bool,
    #[serde(default)]
    pub duration_unit: String,
    #[serde(default)]
    pub duration_value: i64,
    #[serde(default)]
    pub custom_seconds: i64,
    #[serde(default)]
    pub quota_reset_period: String,
    #[serde(default)]
    pub upgrade_group: String,
    #[serde(default)]
    pub subscription_end_at: i64,
    #[serde(default)]
    pub redeemed_at: Option<String>,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub fulfill_error: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiRedeemCodeView {
    pub redemption: OiOiRedemptionSummary,
    #[serde(default)]
    pub subscription: Option<OiOiSubscriptionSummary>,
    #[serde(default)]
    pub balance: Option<OiOiBalanceSummary>,
    #[serde(default)]
    pub state_sync_partial: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OiOiListRedemptionsResponse {
    #[serde(default)]
    items: Vec<OiOiRedemptionHistoryItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiNodeStatus {
    pub installed: bool,
    pub version: Option<String>,
    pub major: Option<u64>,
    pub meets_minimum: bool,
    pub path: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiCodexConfigCheck {
    pub config_toml_exists: bool,
    pub config_toml_valid: bool,
    pub auth_json_exists: bool,
    pub has_api_key: bool,
    pub masked_api_key: String,
    pub base_url: Option<String>,
    pub model: Option<String>,
    pub is_oioi_managed_active: bool,
    pub config_path: String,
    pub auth_path: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiDesktopAppStatus {
    pub installed: bool,
    pub supported: bool,
    #[serde(default)]
    pub app_name: Option<String>,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub bundle_id: Option<String>,
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub has_bundled_codex: bool,
    #[serde(default)]
    pub launch_target: Option<String>,
    #[serde(default)]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiDesktopInstallerInfo {
    pub available: bool,
    #[serde(default)]
    pub platform_key: Option<String>,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub filename: Option<String>,
    #[serde(default)]
    pub download_url: Option<String>,
    #[serde(default)]
    pub size: Option<u64>,
    #[serde(default)]
    pub sha256: Option<String>,
    #[serde(default)]
    pub updated_at: Option<String>,
    pub fallback_url: String,
    pub source: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiDesktopInstallerProgressEvent {
    pub stage: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: f64,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub file_path: Option<String>,
    #[serde(default)]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiDesktopInstallerDownloadResult {
    pub file_path: String,
    pub version: String,
    pub filename: String,
    pub sha256: String,
    pub size: u64,
    pub reused_existing: bool,
    pub opened: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiEnvironmentCheckView {
    pub platform: String,
    pub arch: String,
    pub node: OiOiNodeStatus,
    pub npm: crate::commands::RuntimeBinaryProbe,
    pub codex_cli_version: Option<String>,
    pub codex_config: OiOiCodexConfigCheck,
    #[serde(default)]
    pub desktop_app: OiOiDesktopAppStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiConnectivityProbe {
    pub ok: bool,
    pub status_code: Option<u16>,
    pub latency_ms: u64,
    pub target: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiConnectivityCheckView {
    pub oioi_service: OiOiConnectivityProbe,
    pub newapi_gateway: OiOiConnectivityProbe,
    pub model_count: usize,
    pub remaining_usd: Option<f64>,
    #[serde(default)]
    pub has_active_subscription: Option<bool>,
    #[serde(default)]
    pub subscription_summary: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiBootstrapView {
    pub origin: String,
    pub user: OiOiUserSummary,
    pub account: OiOiAccountSummary,
    pub balance: OiOiBalanceSummary,
    pub subscription: Option<OiOiSubscriptionSummary>,
    pub groups: Vec<OiOiGroupOption>,
    pub unread_portal_count: i64,
    pub desktop_zh_entitlement: OiOiDesktopZhEntitlement,
    pub base_url: String,
    pub site_url: String,
    pub current_model: String,
    pub default_model: String,
    pub models: Vec<String>,
    pub masked_api_key: String,
    pub config_ready: bool,
    pub synced_to_live: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiStatusView {
    pub origin: String,
    pub account: OiOiAccountSummary,
    pub balance: OiOiBalanceSummary,
    pub subscription: Option<OiOiSubscriptionSummary>,
    pub groups: Vec<OiOiGroupOption>,
    pub unread_portal_count: i64,
    pub desktop_zh_entitlement: OiOiDesktopZhEntitlement,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiPortalTicket {
    pub id: u64,
    pub ticket_no: String,
    #[serde(default)]
    pub claim_no: String,
    pub category: String,
    pub content: String,
    pub status: String,
    #[serde(default)]
    pub admin_reply: String,
    #[serde(default)]
    pub replied_at: Option<String>,
    #[serde(default)]
    pub user_unread: bool,
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiPortalBroadcast {
    pub id: u64,
    pub title: String,
    pub content: String,
    #[serde(default)]
    pub unread: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiPortalGroupInvite {
    pub id: String,
    pub group_no: String,
    #[serde(default)]
    pub leader_user_id: u64,
    #[serde(default)]
    pub leader_display_name: String,
    #[serde(default)]
    pub plan_id: u64,
    #[serde(default)]
    pub plan_name: String,
    #[serde(default)]
    pub plan_spec: String,
    #[serde(default)]
    pub original_amount_fen: i64,
    #[serde(default)]
    pub original_amount: String,
    #[serde(default)]
    pub group_amount_fen: i64,
    #[serde(default)]
    pub group_amount: String,
    #[serde(default)]
    pub discount_bps: i64,
    #[serde(default)]
    pub refund_fee_bps: i64,
    #[serde(default)]
    pub expires_at: String,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiPortalExpiredGroupNotice {
    pub id: String,
    pub group_no: String,
    #[serde(default)]
    pub plan_name: String,
    #[serde(default)]
    pub group_amount_fen: i64,
    #[serde(default)]
    pub group_amount: String,
    #[serde(default)]
    pub refund_fee_bps: i64,
    #[serde(default)]
    pub refundable_amount_fen: i64,
    #[serde(default)]
    pub refundable_amount: String,
    #[serde(default)]
    pub expires_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OiOiPortalInboxResponse {
    #[serde(default)]
    unread_count: i64,
    #[serde(default)]
    email: String,
    #[serde(default)]
    email_verified: bool,
    #[serde(default)]
    tickets: Vec<OiOiPortalTicket>,
    #[serde(default)]
    broadcasts: Vec<OiOiPortalBroadcast>,
    #[serde(default)]
    group_invites: Vec<OiOiPortalGroupInvite>,
    #[serde(default)]
    group_expired_notices: Vec<OiOiPortalExpiredGroupNotice>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiPortalInboxView {
    pub origin: String,
    pub unread_count: i64,
    pub email: String,
    pub email_verified: bool,
    pub tickets: Vec<OiOiPortalTicket>,
    pub broadcasts: Vec<OiOiPortalBroadcast>,
    pub group_invites: Vec<OiOiPortalGroupInvite>,
    pub group_expired_notices: Vec<OiOiPortalExpiredGroupNotice>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OiOiCreateTicketResponse {
    ticket: OiOiPortalTicket,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiMarkInboxReadView {
    #[serde(default)]
    pub unread_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiPortalInviteRecord {
    pub kind: String,
    pub username: String,
    #[serde(default)]
    pub plan_name: Option<String>,
    #[serde(default)]
    pub recharge_fen: i64,
    #[serde(default)]
    pub rebate_fen: i64,
    #[serde(default)]
    pub rate_bps: i64,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OiOiPortalInvitesResponse {
    #[serde(default)]
    invite_code: String,
    #[serde(default)]
    invite_url: String,
    #[serde(default)]
    commission_rate_bps: i64,
    #[serde(default)]
    commission_recharge_limit: i64,
    #[serde(default)]
    invitee_count: i64,
    #[serde(default)]
    rebate_balance_fen: i64,
    #[serde(default)]
    total_earned_fen: i64,
    #[serde(default)]
    cash_payout_ratio_bps: i64,
    #[serde(default)]
    cash_payout_preview_fen: i64,
    #[serde(default)]
    records: Vec<OiOiPortalInviteRecord>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiPortalInvitesView {
    pub origin: String,
    pub invite_code: String,
    pub invite_url: String,
    pub commission_rate_bps: i64,
    pub commission_recharge_limit: i64,
    pub invitee_count: i64,
    pub rebate_balance_fen: i64,
    pub total_earned_fen: i64,
    pub cash_payout_ratio_bps: i64,
    pub cash_payout_preview_fen: i64,
    pub records: Vec<OiOiPortalInviteRecord>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiPricingVendor {
    pub id: i64,
    pub name: String,
    pub icon: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiPricingEndpoint {
    pub path: String,
    pub method: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiPricingModelItem {
    pub model_name: String,
    pub description: String,
    pub icon: String,
    pub vendor_id: Option<i64>,
    pub quota_type: i32,
    pub model_ratio: f64,
    pub model_price: f64,
    pub completion_ratio: f64,
    pub owner_by: String,
    pub enable_groups: Vec<String>,
    pub supported_endpoint_types: Vec<String>,
    pub billing_mode: Option<String>,
    pub billing_expr: Option<String>,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OiOiModelPricingView {
    pub site_url: String,
    pub pricing_url: String,
    pub fetched_at: i64,
    pub quota_per_unit: f64,
    pub usd_exchange_rate: f64,
    pub quota_display_type: String,
    pub current_model: Option<String>,
    pub managed_provider_ready: bool,
    pub auto_groups: Vec<String>,
    pub group_ratio: HashMap<String, f64>,
    pub usable_group: HashMap<String, String>,
    pub vendors: Vec<OiOiPricingVendor>,
    pub supported_endpoint: HashMap<String, OiOiPricingEndpoint>,
    pub recommended_order: Vec<String>,
    pub request_order: Vec<String>,
    pub token_order: Vec<String>,
    pub models: Vec<OiOiPricingModelItem>,
}

fn deserialize_null_default<'de, D, T>(deserializer: D) -> Result<T, D::Error>
where
    T: Default + Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    let opt = Option::deserialize(deserializer)?;
    Ok(opt.unwrap_or_default())
}

fn deserialize_string_map_with_null_values<'de, D>(
    deserializer: D,
) -> Result<HashMap<String, String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let raw: Option<HashMap<String, Option<String>>> = Option::deserialize(deserializer)?;
    Ok(raw
        .unwrap_or_default()
        .into_iter()
        .map(|(k, v)| (k, v.unwrap_or_default()))
        .collect())
}

#[derive(Debug, Default, Deserialize)]
struct RawNewApiVendor {
    #[serde(default)]
    id: i64,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    name: String,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    icon: String,
}

#[derive(Debug, Default, Deserialize)]
struct RawNewApiEndpoint {
    #[serde(default, deserialize_with = "deserialize_null_default")]
    path: String,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    method: String,
}

#[derive(Debug, Default, Deserialize)]
struct RawNewApiModelOrder {
    #[serde(default, deserialize_with = "deserialize_null_default")]
    recommended: Vec<String>,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    requests: Vec<String>,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    tokens: Vec<String>,
}

#[derive(Debug, Default, Deserialize)]
struct RawNewApiPricingItem {
    #[serde(default, deserialize_with = "deserialize_null_default")]
    model_name: String,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    description: String,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    icon: String,
    #[serde(default)]
    vendor_id: Option<i64>,
    #[serde(default)]
    quota_type: i32,
    #[serde(default)]
    model_ratio: f64,
    #[serde(default)]
    model_price: f64,
    #[serde(default)]
    completion_ratio: f64,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    owner_by: String,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    enable_groups: Vec<String>,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    supported_endpoint_types: Vec<String>,
    #[serde(default)]
    billing_mode: Option<String>,
    #[serde(default)]
    billing_expr: Option<String>,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    tags: Vec<String>,
}

#[derive(Debug, Default, Deserialize)]
struct RawNewApiPricingResponse {
    #[serde(default)]
    success: bool,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    message: String,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    data: Vec<RawNewApiPricingItem>,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    group_ratio: HashMap<String, f64>,
    #[serde(default, deserialize_with = "deserialize_string_map_with_null_values")]
    usable_group: HashMap<String, String>,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    auto_groups: Vec<String>,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    vendors: Vec<RawNewApiVendor>,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    supported_endpoint: HashMap<String, RawNewApiEndpoint>,
    #[serde(default)]
    model_order: Option<RawNewApiModelOrder>,
}

#[derive(Debug, Default, Deserialize)]
struct RawNewApiStatusData {
    #[serde(default)]
    quota_per_unit: Option<f64>,
    #[serde(default)]
    usd_exchange_rate: Option<f64>,
    #[serde(default)]
    quota_display_type: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
struct RawNewApiStatusResponse {
    #[serde(default)]
    success: bool,
    #[serde(default)]
    data: Option<RawNewApiStatusData>,
}

#[derive(Debug, Deserialize)]
struct OiOiEnvelope<T> {
    #[serde(default)]
    success: bool,
    #[serde(default)]
    message: String,
    #[serde(default)]
    data: Option<T>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct OiOiApiError {
    message: String,
    code: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OiOiTokenExchangeData {
    access_token: String,
    refresh_token: String,
    expires_in: i64,
    user: OiOiUserSummary,
}

pub fn session_file_path() -> PathBuf {
    get_app_config_dir().join(OIOI_SESSION_FILENAME)
}

fn now_unix_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn normalize_oioi_origin_with_policy(
    raw: Option<&str>,
    allow_dev_origins: bool,
) -> Result<String, String> {
    let input = raw.map(str::trim).filter(|s| !s.is_empty());
    let candidate = input.unwrap_or(DEFAULT_OIOI_ORIGIN).trim_end_matches('/');
    let parsed = Url::parse(candidate).map_err(|_| "OiOi 站点地址格式无效".to_string())?;
    let host = parsed
        .host_str()
        .ok_or_else(|| "OiOi 站点地址缺少主机名".to_string())?
        .to_ascii_lowercase();
    if !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
        || (parsed.path() != "" && parsed.path() != "/")
    {
        return Err("OiOi 站点地址不能包含路径、凭据、查询参数或锚点".to_string());
    }
    match parsed.scheme() {
        "https" => {
            if parsed.port().is_some() {
                return Err("OiOi 官方站点不支持自定义端口".to_string());
            }
            let allowed = OFFICIAL_OIOI_HOSTS.contains(&host.as_str())
                || (allow_dev_origins && DEV_OIOI_HOSTS.contains(&host.as_str()));
            if !allowed {
                return Err("不支持的 OiOi 站点地址".to_string());
            }
            Ok(format!("https://{host}"))
        }
        "http" if allow_dev_origins && matches!(host.as_str(), "127.0.0.1" | "localhost") => {
            let port_part = parsed.port().map(|p| format!(":{p}")).unwrap_or_default();
            Ok(format!("http://{host}{port_part}"))
        }
        _ => Err("OiOi 站点地址必须使用官方 HTTPS 域名".to_string()),
    }
}

pub fn normalize_oioi_origin(raw: Option<&str>) -> Result<String, String> {
    normalize_oioi_origin_with_policy(raw, cfg!(debug_assertions))
}

fn validate_managed_endpoint_url(raw: &str, allow_loopback: bool) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("托管服务端点地址不能为空".to_string());
    }
    let parsed = Url::parse(trimmed).map_err(|_| "托管服务端点地址格式无效".to_string())?;
    let host = parsed
        .host_str()
        .ok_or_else(|| "托管服务端点缺少主机名".to_string())?
        .to_ascii_lowercase();
    if !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return Err("托管服务端点地址包含非法组件".to_string());
    }
    match parsed.scheme() {
        "https" => {}
        "http"
            if allow_loopback
                && matches!(host.as_str(), "127.0.0.1" | "localhost" | "[::1]" | "::1") => {}
        _ => return Err("托管服务端点必须使用 HTTPS".to_string()),
    }
    Ok(trimmed.trim_end_matches('/').to_string())
}

pub fn generate_pkce_pair() -> (String, String) {
    let mut verifier_bytes = [0u8; 32];
    verifier_bytes[..16].copy_from_slice(Uuid::new_v4().as_bytes());
    verifier_bytes[16..].copy_from_slice(Uuid::new_v4().as_bytes());
    let code_verifier = URL_SAFE_NO_PAD.encode(verifier_bytes);
    let challenge_hash = Sha256::digest(code_verifier.as_bytes());
    let code_challenge = URL_SAFE_NO_PAD.encode(challenge_hash);
    (code_verifier, code_challenge)
}

fn generate_random_state() -> String {
    let mut state_bytes = [0u8; 24];
    state_bytes[..16].copy_from_slice(Uuid::new_v4().as_bytes());
    state_bytes[16..].copy_from_slice(&Uuid::new_v4().as_bytes()[..8]);
    URL_SAFE_NO_PAD.encode(state_bytes)
}

pub fn mask_api_key(key: &str) -> String {
    let trimmed = key.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 8 {
        return "sk-****".to_string();
    }
    let prefix: String = chars.iter().take(3).collect();
    let suffix: String = chars.iter().skip(chars.len() - 4).collect();
    format!("{prefix}****{suffix}")
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoopbackCallbackParams {
    pub path: String,
    pub code: Option<String>,
    pub state: Option<String>,
    pub error: Option<String>,
    pub error_description: Option<String>,
}

pub fn parse_loopback_callback_query(request_line: &str) -> Option<LoopbackCallbackParams> {
    let mut parts = request_line.split_whitespace();
    let method = parts.next()?;
    let target = parts.next()?;
    if !method.eq_ignore_ascii_case("GET") {
        return None;
    }
    let parsed = Url::parse(&format!("http://127.0.0.1{target}")).ok()?;
    let mut out = LoopbackCallbackParams {
        path: parsed.path().to_string(),
        code: None,
        state: None,
        error: None,
        error_description: None,
    };
    for (k, v) in parsed.query_pairs() {
        match k.as_ref() {
            "code" => out.code = Some(v.into_owned()),
            "state" => out.state = Some(v.into_owned()),
            "error" => out.error = Some(v.into_owned()),
            "error_description" => out.error_description = Some(v.into_owned()),
            _ => {}
        }
    }
    Some(out)
}

pub fn update_codex_toml_fields(
    existing_toml: Option<&str>,
    provider_name: &str,
    base_url: &str,
    model_override: Option<&str>,
    fallback_model: &str,
) -> Result<(String, String), String> {
    let mut doc = match existing_toml.map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => raw
            .parse::<DocumentMut>()
            .unwrap_or_else(|_| DocumentMut::new()),
        None => DocumentMut::new(),
    };

    let current_model = doc
        .get("model")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let chosen_model = model_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .or(current_model)
        .unwrap_or_else(|| fallback_model.trim().to_string());

    doc.remove("model_catalog_json");
    doc["model_provider"] = toml_value("custom");
    doc["model"] = toml_value(chosen_model.clone());
    if doc.get("model_reasoning_effort").is_none() {
        doc["model_reasoning_effort"] = toml_value("high");
    }

    if !doc.get("model_providers").is_some_and(Item::is_table) {
        doc.insert("model_providers", Item::Table(Table::new()));
    }
    if let Some(providers_table) = doc.get_mut("model_providers").and_then(Item::as_table_mut) {
        if !providers_table.get("custom").is_some_and(Item::is_table) {
            providers_table.insert("custom", Item::Table(Table::new()));
        }
        if let Some(custom) = providers_table
            .get_mut("custom")
            .and_then(Item::as_table_mut)
        {
            custom.insert("name", toml_value(provider_name));
            custom.insert("base_url", toml_value(base_url));
            custom.insert("wire_api", toml_value("responses"));
            custom.insert("requires_openai_auth", toml_value(true));
        }
    }

    Ok((doc.to_string(), chosen_model))
}

pub fn build_oioi_codex_provider(
    existing: Option<&Provider>,
    base_url: &str,
    site_url: &str,
    api_key: &str,
    forced_model: Option<&str>,
    fallback_model: &str,
) -> Result<(Provider, String), String> {
    let existing_toml = existing
        .and_then(|p| p.settings_config.get("config"))
        .and_then(Value::as_str);
    let (toml_text, chosen_model) = update_codex_toml_fields(
        existing_toml,
        OIOI_MANAGED_PROVIDER_NAME,
        base_url,
        forced_model,
        fallback_model,
    )?;

    let mut settings_config = existing
        .map(|p| p.settings_config.clone())
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}));
    if let Some(obj) = settings_config.as_object_mut() {
        let mut auth = obj
            .get("auth")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        auth.insert("OPENAI_API_KEY".to_string(), json!(api_key));
        obj.insert("auth".to_string(), Value::Object(auth));
        obj.insert("config".to_string(), json!(toml_text));
    }

    let mut provider = existing.cloned().unwrap_or_else(|| {
        Provider::with_id(
            OIOI_MANAGED_PROVIDER_ID.to_string(),
            OIOI_MANAGED_PROVIDER_NAME.to_string(),
            settings_config.clone(),
            Some(site_url.to_string()),
        )
    });
    provider.id = OIOI_MANAGED_PROVIDER_ID.to_string();
    provider.name = OIOI_MANAGED_PROVIDER_NAME.to_string();
    provider.settings_config = settings_config;
    provider.website_url = Some(site_url.to_string());
    provider.category = Some("third_party".to_string());
    provider.icon = Some("newapi".to_string());
    provider.icon_color = Some("#4C6FFF".to_string());
    if provider.created_at.is_none() {
        provider.created_at = Some(now_unix_secs());
    }
    if provider.sort_index.is_none() {
        provider.sort_index = Some(0);
    }

    Ok((provider, chosen_model))
}

fn load_session_from_disk() -> Option<OiOiSession> {
    let path = session_file_path();
    if !path.exists() {
        return None;
    }
    read_json_file::<OiOiSession>(&path).ok()
}

fn save_session_to_disk(session: &OiOiSession) -> Result<(), String> {
    write_json_file_private(&session_file_path(), session).map_err(|e| e.to_string())
}

fn delete_session_from_disk() {
    let path = session_file_path();
    if path.exists() {
        let _ = std::fs::remove_file(path);
    }
    let _ = crate::settings::set_codex_desktop_zh_launch(false);
}

fn compute_desktop_zh_entitlement_sig(
    origin: &str,
    user_id: u64,
    refresh_token: &str,
    entitlement: &OiOiDesktopZhEntitlement,
) -> String {
    let normalized_origin = normalize_oioi_origin(Some(origin))
        .unwrap_or_else(|_| origin.trim().trim_end_matches('/').to_string());
    let rt_digest = Sha256::digest(refresh_token.as_bytes());
    let rt_hash = URL_SAFE_NO_PAD.encode(&rt_digest[..16]);

    let mut hasher = Sha256::new();
    hasher.update(DESKTOP_ZH_ENTITLEMENT_SIG_DOMAIN.as_bytes());
    hasher.update(b"|");
    hasher.update(normalized_origin.as_bytes());
    hasher.update(b"|");
    hasher.update(user_id.to_string().as_bytes());
    hasher.update(b"|");
    hasher.update(rt_hash.as_bytes());
    hasher.update(b"|");
    hasher.update(entitlement.feature_code.trim().as_bytes());
    hasher.update(b"|");
    hasher.update(if entitlement.paywall_enabled {
        b"1"
    } else {
        b"0"
    });
    hasher.update(b"|");
    hasher.update(if entitlement.unlocked { b"1" } else { b"0" });
    URL_SAFE_NO_PAD.encode(hasher.finalize())
}

fn verify_desktop_zh_entitlement_sig(session: &OiOiSession) -> bool {
    let Some(entitlement) = session.desktop_zh_entitlement.as_ref() else {
        return false;
    };
    let Some(sig) = session.desktop_zh_entitlement_sig.as_deref() else {
        return false;
    };
    let expected = compute_desktop_zh_entitlement_sig(
        &session.origin,
        session.user.id,
        &session.refresh_token,
        entitlement,
    );
    sig.as_bytes().ct_eq(expected.as_bytes()).into()
}

fn is_desktop_zh_launch_authorized_for_session(session: Option<&OiOiSession>) -> bool {
    let Some(session) = session else {
        return false;
    };
    if !verify_desktop_zh_entitlement_sig(session) {
        return false;
    }
    let Some(entitlement) = session.desktop_zh_entitlement.as_ref() else {
        return false;
    };
    !entitlement.paywall_enabled || entitlement.unlocked
}

fn is_desktop_zh_launch_authorized() -> bool {
    let session = load_session_from_disk();
    is_desktop_zh_launch_authorized_for_session(session.as_ref())
}

fn apply_desktop_zh_entitlement_to_session(
    session: &mut OiOiSession,
    mut entitlement: OiOiDesktopZhEntitlement,
) {
    if entitlement.feature_code.trim().is_empty() {
        entitlement.feature_code = DESKTOP_ZH_FEATURE_CODE.to_string();
    }
    let sig = compute_desktop_zh_entitlement_sig(
        &session.origin,
        session.user.id,
        &session.refresh_token,
        &entitlement,
    );
    session.desktop_zh_entitlement = Some(entitlement);
    session.desktop_zh_entitlement_sig = Some(sig);
}

async fn persist_desktop_zh_entitlement(entitlement: &OiOiDesktopZhEntitlement) {
    if entitlement.paywall_enabled && !entitlement.unlocked {
        let _ = crate::settings::set_codex_desktop_zh_launch(false);
    }
    let _guard = OIOI_SESSION_LOCK.lock().await;
    if let Some(mut saved) = load_session_from_disk() {
        apply_desktop_zh_entitlement_to_session(&mut saved, entitlement.clone());
        let _ = save_session_to_disk(&saved);
    }
}

fn build_http_client_with_timeouts(
    timeout_secs: u64,
    connect_timeout_secs: u64,
) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(timeout_secs))
        .connect_timeout(Duration::from_secs(connect_timeout_secs))
        .build()
        .map_err(|e| format!("初始化网络客户端失败: {e}"))
}

fn build_http_client() -> Result<reqwest::Client, String> {
    build_http_client_with_timeouts(20, 10)
}

async fn read_response_text_limited(
    mut resp: reqwest::Response,
    max_bytes: usize,
    label: &str,
) -> Result<String, String> {
    if let Some(len) = resp.content_length() {
        if len > max_bytes as u64 {
            return Err(format!("{label}响应体积超出安全上限 ({len} bytes)"));
        }
    }
    let mut buf = Vec::with_capacity(
        resp.content_length()
            .and_then(|n| usize::try_from(n).ok())
            .map_or(0, |n| n.min(max_bytes)),
    );
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("读取{label}响应失败: {e}"))?
    {
        if buf.len().saturating_add(chunk.len()) > max_bytes {
            return Err(format!("{label}响应体积超出安全上限"));
        }
        buf.extend_from_slice(&chunk);
    }
    String::from_utf8(buf).map_err(|_| format!("{label}响应编码无效 (非 UTF-8)"))
}

pub(crate) fn sanitize_upstream_branding_text(raw: &str) -> String {
    if raw.is_empty() {
        return String::new();
    }
    static RE_NEWAPI_ERROR: OnceLock<Regex> = OnceLock::new();
    static RE_NEWAPI: OnceLock<Regex> = OnceLock::new();
    static RE_OIOIBOT_URL: OnceLock<Regex> = OnceLock::new();
    static RE_OIOIBOT_HOST: OnceLock<Regex> = OnceLock::new();

    let re_newapi_err =
        RE_NEWAPI_ERROR.get_or_init(|| Regex::new(r"(?i)\bnew[- ]?api\s*error\b").unwrap());
    let re_newapi = RE_NEWAPI.get_or_init(|| Regex::new(r"(?i)\bnew[- ]?api\b").unwrap());
    let re_oioibot_url = RE_OIOIBOT_URL.get_or_init(|| {
        Regex::new(r#"(?i)https?://api\.oioibot\.com(?:/[^\s"'（(）)\],;，。：]*)?"#).unwrap()
    });
    let re_oioibot_host =
        RE_OIOIBOT_HOST.get_or_init(|| Regex::new(r"(?i)\bapi\.oioibot\.com\b").unwrap());

    let step1 = re_newapi_err.replace_all(raw, "服务器错误");
    let step2 = re_newapi.replace_all(&step1, "服务器");
    let step3 = re_oioibot_url.replace_all(&step2, "服务器");
    re_oioibot_host.replace_all(&step3, "服务器").into_owned()
}

fn parse_oioi_envelope_str_with_error<T: for<'de> Deserialize<'de>>(
    status: reqwest::StatusCode,
    body: &str,
) -> Result<T, OiOiApiError> {
    let envelope: OiOiEnvelope<Value> = serde_json::from_str(body).map_err(|e| {
        let message = if status.is_server_error() || status.is_client_error() {
            format!("OiOi 服务返回 HTTP {}: {}", status.as_u16(), body.trim())
        } else {
            format!("解析 OiOi 响应失败: {e}")
        };
        OiOiApiError {
            message: sanitize_upstream_branding_text(&message),
            code: None,
        }
    })?;
    if !status.is_success() || !envelope.success {
        let code = envelope
            .data
            .as_ref()
            .and_then(|v| v.get("code"))
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let msg = if envelope.message.trim().is_empty() {
            format!("HTTP {}", status.as_u16())
        } else {
            sanitize_upstream_branding_text(envelope.message.trim())
        };
        return Err(OiOiApiError { message: msg, code });
    }
    let data = envelope.data.ok_or_else(|| OiOiApiError {
        message: "OiOi 服务响应缺少数据内容".to_string(),
        code: None,
    })?;
    serde_json::from_value::<T>(data).map_err(|e| OiOiApiError {
        message: format!("解析 OiOi 响应失败: {e}"),
        code: None,
    })
}

async fn parse_oioi_response_with_error<T: for<'de> Deserialize<'de>>(
    resp: reqwest::Response,
) -> Result<T, OiOiApiError> {
    let status = resp.status();
    let body = read_response_text_limited(resp, MAX_OIOI_RESPONSE_BYTES, " OiOi 服务端")
        .await
        .map_err(|message| OiOiApiError {
            message,
            code: None,
        })?;
    parse_oioi_envelope_str_with_error(status, &body)
}

async fn parse_oioi_response<T: for<'de> Deserialize<'de>>(
    resp: reqwest::Response,
) -> Result<T, String> {
    parse_oioi_response_with_error(resp)
        .await
        .map_err(|err| err.message)
}

pub async fn get_session_view() -> OiOiSessionView {
    let _guard = OIOI_SESSION_LOCK.lock().await;
    match load_session_from_disk() {
        Some(sess) => match normalize_oioi_origin(Some(&sess.origin)) {
            Ok(valid_origin) => OiOiSessionView {
                authenticated: true,
                origin: valid_origin,
                user: Some(sess.user),
            },
            Err(_) => OiOiSessionView {
                authenticated: false,
                origin: DEFAULT_OIOI_ORIGIN.to_string(),
                user: None,
            },
        },
        None => OiOiSessionView {
            authenticated: false,
            origin: DEFAULT_OIOI_ORIGIN.to_string(),
            user: None,
        },
    }
}

fn escape_html(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

fn html_page_response(status_line: &str, title: &str, message: &str) -> String {
    let safe_title = escape_html(title);
    let safe_message = escape_html(message);
    let body = format!(
        "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\"/><title>{safe_title}</title>\
<style>body{{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f8fafc;color:#0f172a;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;}}\
.card{{background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:32px 36px;max-width:440px;box-shadow:0 10px 30px rgba(15,23,42,.08);text-align:center;}}\
h1{{font-size:20px;margin:0 0 10px;}}p{{font-size:14px;color:#475569;line-height:1.6;margin:0;}}</style></head>\
<body><div class=\"card\"><h1>{safe_title}</h1><p>{safe_message}</p></div></body></html>"
    );
    format!(
        "HTTP/1.1 {status_line}\r\n\
Content-Type: text/html; charset=utf-8\r\n\
Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'\r\n\
X-Content-Type-Options: nosniff\r\n\
Referrer-Policy: no-referrer\r\n\
Cache-Control: no-store\r\n\
Content-Length: {}\r\n\
Connection: close\r\n\r\n{}",
        body.len(),
        body
    )
}

#[cfg(test)]
async fn wait_for_loopback_code(
    listener: TcpListener,
    expected_state: &str,
) -> Result<String, String> {
    wait_for_loopback_code_with_cancel(listener, expected_state, None).await
}

async fn wait_for_loopback_code_with_cancel(
    listener: TcpListener,
    expected_state: &str,
    mut cancel_rx: Option<tokio::sync::oneshot::Receiver<()>>,
) -> Result<String, String> {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(LOGIN_CALLBACK_TIMEOUT_SECS);
    loop {
        let now = tokio::time::Instant::now();
        if now >= deadline {
            return Err("登录授权超时，请重新点击登录".to_string());
        }
        let remaining = deadline - now;
        let accept_res = match cancel_rx.as_mut() {
            Some(rx) => {
                tokio::select! {
                    _ = rx => return Err(OIOI_LOGIN_CANCELLED_CODE.to_string()),
                    res = tokio::time::timeout(remaining, listener.accept()) => res,
                }
            }
            None => tokio::time::timeout(remaining, listener.accept()).await,
        };
        let (mut stream, _addr): (_, SocketAddr) = accept_res
            .map_err(|_| "登录授权超时，请重新点击登录".to_string())?
            .map_err(|e| format!("接收登录回调失败: {e}"))?;

        let mut buf = [0u8; 4096];
        let read_res = tokio::time::timeout(
            remaining.min(Duration::from_secs(LOOPBACK_READ_TIMEOUT_SECS)),
            stream.read(&mut buf),
        )
        .await;
        let n = match read_res {
            Ok(Ok(n)) if n > 0 => n,
            _ => continue,
        };
        let req_text = String::from_utf8_lossy(&buf[..n]);
        let request_line = req_text.lines().next().unwrap_or("");
        let Some(params) = parse_loopback_callback_query(request_line) else {
            let _ = stream
                .write_all(
                    html_page_response("400 Bad Request", "无效请求", "不支持的回调请求。")
                        .as_bytes(),
                )
                .await;
            let _ = stream.shutdown().await;
            continue;
        };
        if params.path != "/callback" {
            let _ = stream
                .write_all(
                    b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                )
                .await;
            let _ = stream.shutdown().await;
            continue;
        }

        if params.state.as_deref() != Some(expected_state) {
            let state_err_msg = crate::edition::apply_brand_name(
                "state 参数不匹配，请回到 OiOi-Codex 重新发起登录。",
            );
            let _ = stream
                .write_all(
                    html_page_response("400 Bad Request", "安全校验失败", &state_err_msg)
                        .as_bytes(),
                )
                .await;
            let _ = stream.shutdown().await;
            continue;
        }

        if let Some(err_code) = params.error {
            let desc = params.error_description.unwrap_or_else(|| {
                crate::edition::apply_brand_name("授权未通过，请返回 OiOi-Codex 重试。")
            });
            let _ = stream
                .write_all(
                    html_page_response(
                        "400 Bad Request",
                        "登录未完成",
                        &format!("{err_code}: {desc}"),
                    )
                    .as_bytes(),
                )
                .await;
            let _ = stream.shutdown().await;
            return Err(format!("OiOi 登录未完成: {desc}"));
        }

        let Some(code) = params.code.filter(|c| !c.trim().is_empty()) else {
            let _ = stream
                .write_all(
                    html_page_response(
                        "400 Bad Request",
                        "缺少授权码",
                        "回调地址未携带授权码，请重试。",
                    )
                    .as_bytes(),
                )
                .await;
            let _ = stream.shutdown().await;
            return Err("登录回调缺少授权码".to_string());
        };

        let success_msg =
            crate::edition::apply_brand_name("已登录 OiOi-Codex 桌面端，正在自动返回并同步配置。");
        let _ = stream
            .write_all(html_page_response("200 OK", "OiOi 账号授权成功", &success_msg).as_bytes())
            .await;
        let _ = stream.shutdown().await;
        return Ok(code);
    }
}

async fn ensure_valid_session_locked(client: &reqwest::Client) -> Result<OiOiSession, String> {
    let mut session =
        load_session_from_disk().ok_or_else(|| "尚未登录 OiOi 账号，请先点击登录".to_string())?;
    session.origin = normalize_oioi_origin(Some(&session.origin))
        .map_err(|_| "本地登录会话的站点地址不受信任，请重新登录".to_string())?;
    if session.expires_at > now_unix_secs() + 60 {
        return Ok(session);
    }

    let url = format!("{}/api/codex/auth/refresh", session.origin);
    let resp = client
        .post(&url)
        .json(&json!({ "refreshToken": session.refresh_token }))
        .send()
        .await
        .map_err(|e| format!("刷新 OiOi 登录状态失败: {e}"))?;

    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("OiOi 登录状态已失效，请重新登录".to_string());
    }

    let refreshed: OiOiTokenExchangeData = parse_oioi_response(resp).await?;
    let preserved_entitlement = if verify_desktop_zh_entitlement_sig(&session) {
        session.desktop_zh_entitlement.clone()
    } else {
        None
    };
    session.access_token = refreshed.access_token;
    session.refresh_token = refreshed.refresh_token;
    session.expires_at = now_unix_secs() + refreshed.expires_in.max(60);
    session.user = refreshed.user;
    if let Some(ent) = preserved_entitlement {
        apply_desktop_zh_entitlement_to_session(&mut session, ent);
    } else {
        session.desktop_zh_entitlement = None;
        session.desktop_zh_entitlement_sig = None;
    }
    save_session_to_disk(&session)?;
    Ok(session)
}

async fn get_authed_session() -> Result<(reqwest::Client, OiOiSession), String> {
    let client = build_http_client()?;
    let _guard = OIOI_SESSION_LOCK.lock().await;
    let session = ensure_valid_session_locked(&client).await?;
    Ok((client, session))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SyncProviderActivation {
    /// 始终激活托管供应商（显式登录 OiOi 账号、在托管面板保存/设置模型等主动操作）
    ForceActivate,
    /// 仅在首次创建托管供应商或当前无激活供应商时激活；若托管供应商已存在且用户已切换到其它模式（如 Codex官方版），仅刷新 DB，绝不抢切。
    PreserveExistingCurrent,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct SyncProviderOutcome {
    chosen_model: String,
    switched_to_managed: bool,
    managed_active: bool,
}

struct SyncProviderParams<'a> {
    base_url: &'a str,
    site_url: &'a str,
    api_key: &'a str,
    forced_model: Option<&'a str>,
    fallback_model: &'a str,
    activation: SyncProviderActivation,
}

fn extract_provider_endpoints(existing: &Provider) -> (String, String) {
    let existing_toml = existing
        .settings_config
        .get("config")
        .and_then(Value::as_str);
    let base_url = existing_toml
        .and_then(crate::codex_config::extract_codex_base_url)
        .unwrap_or_else(|| "https://api.oioibot.com/v1".to_string());
    let site_url = existing
        .website_url
        .clone()
        .unwrap_or_else(|| "https://api.oioibot.com".to_string());
    (base_url, site_url)
}

fn sync_provider_core(
    state: &AppState,
    params: SyncProviderParams<'_>,
) -> Result<SyncProviderOutcome, String> {
    let existing = state
        .db
        .get_provider_by_id(OIOI_MANAGED_PROVIDER_ID, &AppType::Codex)
        .map_err(|e| e.to_string())?;
    let (provider, chosen_model) = build_oioi_codex_provider(
        existing.as_ref(),
        params.base_url,
        params.site_url,
        params.api_key,
        params.forced_model,
        params.fallback_model,
    )?;

    let created_first_time = existing.is_none();
    if existing.is_some() {
        ProviderService::update(
            state,
            AppType::Codex,
            Some(OIOI_MANAGED_PROVIDER_ID),
            provider,
        )
        .map_err(|e| e.to_string())?;
    } else {
        ProviderService::add(state, AppType::Codex, provider, true).map_err(|e| e.to_string())?;
    }

    let current = ProviderService::current(state, AppType::Codex).map_err(|e| e.to_string())?;
    let should_switch = current != OIOI_MANAGED_PROVIDER_ID
        && (matches!(params.activation, SyncProviderActivation::ForceActivate)
            || created_first_time
            || current.trim().is_empty());

    if should_switch {
        ProviderService::switch(state, AppType::Codex, OIOI_MANAGED_PROVIDER_ID)
            .map_err(|e| e.to_string())?;
        return Ok(SyncProviderOutcome {
            chosen_model,
            switched_to_managed: true,
            managed_active: true,
        });
    }

    Ok(SyncProviderOutcome {
        chosen_model,
        switched_to_managed: false,
        managed_active: current == OIOI_MANAGED_PROVIDER_ID,
    })
}

fn sync_provider_blocking(
    state: &AppState,
    app_handle: &AppHandle,
    params: SyncProviderParams<'_>,
) -> Result<SyncProviderOutcome, String> {
    let outcome = sync_provider_core(state, params)?;
    if outcome.switched_to_managed {
        crate::tray::refresh_tray_menu(app_handle);
        let _ = app_handle.emit(
            "provider-switched",
            json!({
                "appType": "codex",
                "providerId": OIOI_MANAGED_PROVIDER_ID,
            }),
        );
    }
    Ok(outcome)
}

pub fn build_oauth_authorize_url(
    origin: &str,
    redirect_uri: &str,
    oauth_state: &str,
    code_challenge: &str,
    is_agent: bool,
) -> Result<Url, String> {
    let mut auth_url = Url::parse(&format!("{origin}/oauth/authorize"))
        .map_err(|_| "构建 OiOi 登录地址失败".to_string())?;
    {
        let mut query = auth_url.query_pairs_mut();
        query
            .append_pair("response_type", "code")
            .append_pair("client_id", OIOI_CLIENT_ID)
            .append_pair("redirect_uri", redirect_uri)
            .append_pair("scope", "openid profile email")
            .append_pair("state", oauth_state)
            .append_pair("code_challenge", code_challenge)
            .append_pair("code_challenge_method", "S256");
        if is_agent {
            query.append_pair("channel", "agent");
        }
    }
    Ok(auth_url)
}

pub fn build_auth_exchange_body(
    code: &str,
    redirect_uri: &str,
    code_verifier: &str,
    device_name: &str,
    edition: &str,
) -> Value {
    json!({
        "code": code,
        "redirectUri": redirect_uri,
        "codeVerifier": code_verifier,
        "deviceName": device_name,
        "platform": std::env::consts::OS,
        "appVersion": env!("CARGO_PKG_VERSION"),
        "edition": edition,
    })
}

pub async fn login_and_bootstrap(
    app: &AppHandle,
    state: &AppState,
    raw_origin: Option<String>,
) -> Result<OiOiBootstrapView, String> {
    let origin = normalize_oioi_origin(raw_origin.as_deref())?;
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("启动本地登录回调监听失败: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("读取本地回调端口失败: {e}"))?
        .port();
    let redirect_uri = format!("http://127.0.0.1:{port}/callback");
    let (code_verifier, code_challenge) = generate_pkce_pair();
    let oauth_state = generate_random_state();

    let auth_url = build_oauth_authorize_url(
        &origin,
        &redirect_uri,
        &oauth_state,
        &code_challenge,
        crate::edition::IS_AGENT_EDITION,
    )?;

    let (cancel_tx, cancel_rx) = tokio::sync::oneshot::channel();
    let attempt_id = NEXT_LOGIN_ATTEMPT_ID.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let prev_control = {
        let mut slot = PENDING_LOGIN_CONTROL
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        slot.replace(PendingLoginControl {
            id: attempt_id,
            auth_url: auth_url.as_str().to_string(),
            origin: origin.clone(),
            callback_port: port,
            cancel_tx: Some(cancel_tx),
        })
    };
    if let Some(mut prev) = prev_control {
        if let Some(tx) = prev.cancel_tx.take() {
            let _ = tx.send(());
        }
    }
    let _pending_guard = PendingLoginGuard {
        id: attempt_id,
        app: app.clone(),
    };

    if let Err(err) = open_oauth_login_window(app, attempt_id, &auth_url, &origin, port).await {
        if crate::edition::IS_AGENT_EDITION {
            return Err(format!("打开内置登录窗口失败: {err}"));
        }
        log::warn!("内置登录窗口创建失败，回退系统浏览器: {err}");
        crate::host_open::open_url(app, auth_url.as_str())
            .map_err(|e| format!("打开登录窗口与系统浏览器均失败: {e}"))?;
    }

    let code = wait_for_loopback_code_with_cancel(listener, &oauth_state, Some(cancel_rx)).await?;
    drop(_pending_guard);

    let client = build_http_client()?;
    let exchange_url = format!("{origin}/api/codex/auth/exchange");
    let device_name = std::env::var("HOSTNAME")
        .or_else(|_| std::env::var("COMPUTERNAME"))
        .unwrap_or_else(|_| format!("{} Desktop", crate::edition::APP_DISPLAY_NAME));
    let exchange_body = build_auth_exchange_body(
        &code,
        &redirect_uri,
        &code_verifier,
        &device_name,
        crate::edition::APP_EDITION,
    );
    let resp = client
        .post(&exchange_url)
        .json(&exchange_body)
        .send()
        .await
        .map_err(|e| format!("换取 OiOi 登录凭证失败: {e}"))?;

    let exchanged: OiOiTokenExchangeData = parse_oioi_response(resp).await?;
    let session = OiOiSession {
        origin,
        access_token: exchanged.access_token,
        refresh_token: exchanged.refresh_token,
        expires_at: now_unix_secs() + exchanged.expires_in.max(60),
        user: exchanged.user,
        desktop_zh_entitlement: None,
        desktop_zh_entitlement_sig: None,
    };
    {
        let _guard = OIOI_SESSION_LOCK.lock().await;
        save_session_to_disk(&session)?;
    }

    bootstrap_and_sync_with_activation(app, state, SyncProviderActivation::ForceActivate).await
}

pub async fn bootstrap_and_sync(
    app: &AppHandle,
    state: &AppState,
) -> Result<OiOiBootstrapView, String> {
    bootstrap_and_sync_with_activation(app, state, SyncProviderActivation::PreserveExistingCurrent)
        .await
}

async fn bootstrap_and_sync_with_activation(
    app: &AppHandle,
    state: &AppState,
    activation: SyncProviderActivation,
) -> Result<OiOiBootstrapView, String> {
    let (client, session) = get_authed_session().await?;
    let url = format!("{}/api/codex/bootstrap", session.origin);
    let resp = client
        .get(&url)
        .bearer_auth(&session.access_token)
        .send()
        .await
        .map_err(|e| format!("获取 OiOi 托管配置失败: {e}"))?;

    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("OiOi 登录已失效，请重新登录".to_string());
    }

    let payload: OiOiBootstrapResponse = parse_oioi_response(resp).await?;
    let desktop_zh_entitlement = payload
        .desktop_zh_entitlement
        .unwrap_or_else(OiOiDesktopZhEntitlement::default_locked);
    if desktop_zh_entitlement.paywall_enabled && !desktop_zh_entitlement.unlocked {
        let _ = crate::settings::set_codex_desktop_zh_launch(false);
    }
    {
        let _guard = OIOI_SESSION_LOCK.lock().await;
        if let Some(mut saved) = load_session_from_disk() {
            saved.user = payload.user.clone();
            apply_desktop_zh_entitlement_to_session(&mut saved, desktop_zh_entitlement.clone());
            let _ = save_session_to_disk(&saved);
        }
    }

    let app_handle = app.clone();
    let app_state = state.clone();
    let base_url =
        validate_managed_endpoint_url(&payload.provider.base_url, cfg!(debug_assertions))?;
    let site_url =
        validate_managed_endpoint_url(&payload.provider.site_url, cfg!(debug_assertions))?;
    let base_url_for_task = base_url.clone();
    let site_url_for_task = site_url.clone();
    let api_key = payload.provider.api_key.clone();
    let fallback_model = payload.provider.default_model.clone();
    let outcome = tokio::task::spawn_blocking(move || {
        sync_provider_blocking(
            &app_state,
            &app_handle,
            SyncProviderParams {
                base_url: &base_url_for_task,
                site_url: &site_url_for_task,
                api_key: &api_key,
                forced_model: None,
                fallback_model: &fallback_model,
                activation,
            },
        )
    })
    .await
    .map_err(|e| format!("写入 Codex 配置任务失败: {e}"))??;

    Ok(OiOiBootstrapView {
        origin: session.origin,
        user: payload.user,
        account: payload.account,
        balance: payload.balance,
        subscription: payload.subscription,
        groups: payload.groups,
        unread_portal_count: payload.unread_portal_count,
        desktop_zh_entitlement,
        base_url,
        site_url,
        current_model: outcome.chosen_model,
        default_model: payload.provider.default_model,
        models: payload.provider.models,
        masked_api_key: mask_api_key(&payload.provider.api_key),
        config_ready: true,
        synced_to_live: outcome.managed_active,
    })
}

pub async fn fetch_status() -> Result<OiOiStatusView, String> {
    let (client, session) = get_authed_session().await?;
    let url = format!("{}/api/codex/status", session.origin);
    let resp = client
        .get(&url)
        .bearer_auth(&session.access_token)
        .send()
        .await
        .map_err(|e| format!("刷新 OiOi 订阅与账户状态失败: {e}"))?;

    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("OiOi 登录已失效，请重新登录".to_string());
    }
    let payload: OiOiStatusResponse = parse_oioi_response(resp).await?;
    let desktop_zh_entitlement = payload
        .desktop_zh_entitlement
        .unwrap_or_else(OiOiDesktopZhEntitlement::default_locked);
    persist_desktop_zh_entitlement(&desktop_zh_entitlement).await;
    Ok(OiOiStatusView {
        origin: session.origin,
        account: payload.account,
        balance: payload.balance,
        subscription: payload.subscription,
        groups: payload.groups,
        unread_portal_count: payload.unread_portal_count,
        desktop_zh_entitlement,
    })
}

fn validate_codex_model_name(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.chars().count() > 256
        || trimmed
            .chars()
            .any(|ch| ch.is_control() || ch.is_whitespace())
    {
        return Err("模型名称格式无效".to_string());
    }
    Ok(trimmed.to_string())
}

const DEFAULT_CODEX_ULTRA_REASONING_LEVELS: &[&str] =
    &["low", "medium", "high", "xhigh", "max", "ultra"];

fn has_token_boundary_prefix(text: &str, prefixes: &[&str]) -> bool {
    prefixes.iter().any(|prefix| {
        text.strip_prefix(prefix).is_some_and(|rest| {
            rest.is_empty()
                || rest
                    .as_bytes()
                    .first()
                    .is_some_and(|b| matches!(b, b'-' | b'_' | b'.' | b'0'..=b'9'))
        })
    })
}

fn contains_token_segment(text: &str, tokens: &[&str]) -> bool {
    let is_sep = |b: u8| matches!(b, b'-' | b'_' | b'.');
    let bytes = text.as_bytes();
    tokens.iter().any(|token| {
        let mut start = 0;
        while let Some(rel) = text[start..].find(token) {
            let idx = start + rel;
            let end = idx + token.len();
            let left_ok = idx == 0 || is_sep(bytes[idx - 1]);
            let right_ok = end == bytes.len() || is_sep(bytes[end]) || bytes[end].is_ascii_digit();
            if left_ok && right_ok {
                return true;
            }
            start = idx + 1;
        }
        false
    })
}

fn is_gpt_model_id_ascii(text: &str) -> bool {
    let bytes = text.as_bytes();
    let mut start = 0;
    while let Some(rel) = text[start..].find("gpt-") {
        let idx = start + rel;
        let left_ok = idx == 0 || !bytes[idx - 1].is_ascii_alphanumeric();
        if left_ok {
            return true;
        }
        start = idx + 1;
    }
    false
}

fn is_codex_ultra_default_model(model: &str) -> bool {
    const EXTENDED_FAMILIES: &[&str] = &[
        "claude",
        "gemini",
        "gemma",
        "deepseek",
        "qwen",
        "qwq",
        "glm",
        "chatglm",
        "kimi",
        "moonshot",
        "minimax",
        "grok",
        "llama",
        "mistral",
        "mixtral",
        "codestral",
        "devstral",
        "mimo",
        "doubao",
        "seed",
        "hunyuan",
        "ernie",
        "yi",
        "step",
        "command",
        "sonar",
        "nova",
        "amazon",
        "cohere",
        "jamba",
    ];
    const NON_CHAT_TOKENS: &[&str] = &[
        "image",
        "images",
        "dall-e",
        "dalle",
        "flux",
        "midjourney",
        "mj",
        "ideogram",
        "imagen",
        "recraft",
        "sdxl",
        "stable-diffusion",
        "seedream",
        "kolors",
        "wanx",
        "cogview",
        "banana",
        "nanobanana",
        "embedding",
        "embeddings",
        "embed",
        "bge",
        "tts",
        "whisper",
        "transcribe",
        "transcription",
        "speech",
        "realtime",
        "suno",
        "udio",
        "audio",
        "moderation",
        "rerank",
        "reranker",
        "sora",
        "veo",
        "kling",
        "runway",
        "video",
        "luma",
        "pika",
        "hailuo",
        "vidu",
    ];

    let trimmed = model.trim().to_ascii_lowercase();
    if trimmed.is_empty() {
        return false;
    }
    let base = trimmed.rsplit('/').next().unwrap_or(trimmed.as_str());
    if base.is_empty() {
        return false;
    }
    if has_token_boundary_prefix(base, EXTENDED_FAMILIES)
        || contains_token_segment(base, NON_CHAT_TOKENS)
    {
        return false;
    }
    let is_o_series = ["o1", "o3", "o4"]
        .iter()
        .any(|prefix| base == *prefix || base.starts_with(&format!("{prefix}-")));
    is_gpt_model_id_ascii(base) || contains_token_segment(base, &["codex"]) || is_o_series
}

fn build_default_catalog_entry(model: &str) -> Value {
    if is_codex_ultra_default_model(model) {
        json!({
            "model": model,
            "displayName": model,
            "reasoningLevels": DEFAULT_CODEX_ULTRA_REASONING_LEVELS,
        })
    } else {
        json!({
            "model": model,
            "displayName": model,
        })
    }
}

fn set_model_core(state: &AppState, target: &str) -> Result<(String, bool), String> {
    let existing = state
        .db
        .get_provider_by_id(OIOI_MANAGED_PROVIDER_ID, &AppType::Codex)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "尚未同步 OiOi Codex 托管配置，请先点击刷新或重新同步".to_string())?;
    let api_key = existing
        .settings_config
        .pointer("/auth/OPENAI_API_KEY")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let (base_url, site_url) = extract_provider_endpoints(&existing);

    let (mut provider, chosen_model) = build_oioi_codex_provider(
        Some(&existing),
        &base_url,
        &site_url,
        &api_key,
        Some(target),
        target,
    )?;

    let existing_models = existing
        .settings_config
        .pointer("/modelCatalog/models")
        .and_then(Value::as_array)
        .cloned();
    let is_proxy = crate::mode::current::mode_state(&AppType::Codex).is_proxy();
    let catalog_input = match existing_models {
        Some(models) if !models.is_empty() => Some(models),
        _ if is_proxy => Some(vec![build_default_catalog_entry(&chosen_model)]),
        _ => None,
    };
    if let Some(items) = catalog_input {
        apply_model_catalog_to_settings(&mut provider.settings_config, &chosen_model, Some(items))?;
    }

    ProviderService::update(
        state,
        AppType::Codex,
        Some(OIOI_MANAGED_PROVIDER_ID),
        provider,
    )
    .map_err(|e| e.to_string())?;

    let current = ProviderService::current(state, AppType::Codex).map_err(|e| e.to_string())?;
    let switched_to_managed = if current != OIOI_MANAGED_PROVIDER_ID {
        ProviderService::switch(state, AppType::Codex, OIOI_MANAGED_PROVIDER_ID)
            .map_err(|e| e.to_string())?;
        true
    } else {
        false
    };
    Ok((chosen_model, switched_to_managed))
}

pub async fn set_model(app: &AppHandle, state: &AppState, model: String) -> Result<String, String> {
    let target = validate_codex_model_name(&model)?;
    let app_handle = app.clone();
    let app_state = state.clone();
    tokio::task::spawn_blocking(move || {
        let (chosen_model, switched_to_managed) = set_model_core(&app_state, &target)?;
        if switched_to_managed {
            crate::tray::refresh_tray_menu(&app_handle);
            let _ = app_handle.emit(
                "provider-switched",
                json!({
                    "appType": "codex",
                    "providerId": OIOI_MANAGED_PROVIDER_ID,
                }),
            );
        }
        Ok(chosen_model)
    })
    .await
    .map_err(|e| format!("更新模型配置任务失败: {e}"))?
}

const ALLOWED_MODEL_CATALOG_KEYS: &[&str] = &[
    "model",
    "displayName",
    "display_name",
    "contextWindow",
    "context_window",
    "supportsParallelToolCalls",
    "supports_parallel_tool_calls",
    "inputModalities",
    "input_modalities",
    "baseInstructions",
    "base_instructions",
    "reasoningLevels",
    "reasoning_levels",
    "defaultReasoningLevel",
    "default_reasoning_level",
];

fn is_loopback_gateway_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return false;
    }
    let Ok(parsed) = Url::parse(trimmed) else {
        return false;
    };
    match parsed.host() {
        Some(Host::Domain(domain)) => {
            let lower = domain.trim_end_matches('.').to_ascii_lowercase();
            lower == "localhost" || lower.ends_with(".localhost")
        }
        Some(Host::Ipv4(ip)) => ip.is_loopback() || ip.is_unspecified(),
        Some(Host::Ipv6(ip)) => ip.is_loopback() || ip.is_unspecified(),
        None => false,
    }
}

fn is_proxy_placeholder_key(key: &str) -> bool {
    key.trim().contains("PROXY_MANAGED")
}

fn read_managed_provider_credentials_blocking(
    state: &AppState,
) -> Result<(String, String, String), String> {
    let existing = state
        .db
        .get_provider_by_id(OIOI_MANAGED_PROVIDER_ID, &AppType::Codex)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "尚未同步 OiOi Codex 托管配置，请先点击刷新或重新同步".to_string())?;
    let api_key = existing
        .settings_config
        .pointer("/auth/OPENAI_API_KEY")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    let (base_url, site_url) = extract_provider_endpoints(&existing);
    Ok((base_url, site_url, api_key))
}

fn apply_model_catalog_to_settings(
    settings_config: &mut Value,
    default_model: &str,
    catalog_models: Option<Vec<Value>>,
) -> Result<(Vec<String>, bool), String> {
    if !settings_config.is_object() {
        *settings_config = json!({});
    }
    let prev_models = settings_config
        .get("modelCatalog")
        .and_then(|cat| cat.get("models"))
        .and_then(Value::as_array)
        .filter(|arr| !arr.is_empty())
        .cloned();

    let mut sanitized_items: Vec<Value> = match catalog_models {
        None => Vec::new(),
        Some(items) => {
            let mut seen = std::collections::HashSet::new();
            let mut out = Vec::with_capacity(items.len());
            for item in items {
                let obj = item
                    .as_object()
                    .ok_or_else(|| "模型列表条目格式无效".to_string())?;
                let raw_model = obj
                    .get("model")
                    .and_then(Value::as_str)
                    .ok_or_else(|| "模型列表条目缺少模型 ID".to_string())?;
                let valid_model = validate_codex_model_name(raw_model)?;
                if !seen.insert(valid_model.clone()) {
                    continue;
                }
                let mut filtered = serde_json::Map::new();
                for (key, value) in obj {
                    if ALLOWED_MODEL_CATALOG_KEYS.contains(&key.as_str()) {
                        if key == "model" {
                            filtered.insert(key.clone(), Value::String(valid_model.clone()));
                        } else {
                            filtered.insert(key.clone(), value.clone());
                        }
                    }
                }
                out.push(Value::Object(filtered));
            }
            out
        }
    };

    let root = settings_config
        .as_object_mut()
        .ok_or_else(|| "托管配置格式无效".to_string())?;

    if sanitized_items.is_empty() {
        if let Some(catalog_obj) = root.get_mut("modelCatalog").and_then(Value::as_object_mut) {
            catalog_obj.remove("models");
            if catalog_obj.is_empty() {
                root.remove("modelCatalog");
            }
        }
        return Ok((Vec::new(), prev_models.is_some()));
    }

    if let Some(pos) = sanitized_items
        .iter()
        .position(|item| item.get("model").and_then(Value::as_str) == Some(default_model))
    {
        if pos > 0 {
            let entry = sanitized_items.remove(pos);
            sanitized_items.insert(0, entry);
        }
    } else {
        sanitized_items.insert(0, build_default_catalog_entry(default_model));
    }

    let model_ids: Vec<String> = sanitized_items
        .iter()
        .filter_map(|item| {
            item.get("model")
                .and_then(Value::as_str)
                .map(str::to_string)
        })
        .collect();
    let changed = prev_models.as_deref() != Some(sanitized_items.as_slice());

    if !root.get("modelCatalog").is_some_and(Value::is_object) {
        root.insert("modelCatalog".to_string(), json!({}));
    }
    if let Some(catalog_obj) = root.get_mut("modelCatalog").and_then(Value::as_object_mut) {
        catalog_obj.insert("models".to_string(), Value::Array(sanitized_items));
    }

    Ok((model_ids, changed))
}

pub async fn fetch_upstream_models(state: &AppState) -> Result<Vec<String>, String> {
    let app_state = state.clone();
    let (base_url, _site_url, api_key) =
        tokio::task::spawn_blocking(move || read_managed_provider_credentials_blocking(&app_state))
            .await
            .map_err(|e| format!("读取托管网关配置任务失败: {e}"))??;

    if api_key.trim().is_empty() {
        return Err("尚未同步 OiOi Codex 托管配置，请先点击「重新同步」".to_string());
    }

    let fetched = crate::services::model_fetch::fetch_models(
        &base_url, &api_key, false, None, None, None, None,
    )
    .await?;

    let mut seen = std::collections::HashSet::new();
    let mut models = Vec::with_capacity(fetched.len());
    for item in fetched {
        let trimmed = item.id.trim().to_string();
        if !trimmed.is_empty() && seen.insert(trimmed.clone()) {
            models.push(trimmed);
        }
    }
    Ok(models)
}

pub async fn save_model_config(
    app: &AppHandle,
    state: &AppState,
    request: OiOiSaveModelConfigRequest,
) -> Result<OiOiSaveModelConfigView, String> {
    if request.enable_routing && request.exit_routing {
        return Err("不能同时请求开启路由和退出路由".to_string());
    }
    let default_model = validate_codex_model_name(&request.default_model)?;
    let mode_before = crate::mode::current::mode_state(&AppType::Codex);
    let catalog_models_input = request.catalog_models;
    let preserve_active_provider = request.preserve_active_provider;

    let app_handle = app.clone();
    let app_state = state.clone();
    let (chosen_model, resulting_catalog_models, catalog_changed) =
        tokio::task::spawn_blocking(move || -> Result<(String, Vec<String>, bool), String> {
            let existing = app_state
                .db
                .get_provider_by_id(OIOI_MANAGED_PROVIDER_ID, &AppType::Codex)
                .map_err(|e| e.to_string())?
                .ok_or_else(|| {
                    "尚未同步 OiOi Codex 托管配置，请先点击刷新或重新同步".to_string()
                })?;
            let api_key = existing
                .settings_config
                .pointer("/auth/OPENAI_API_KEY")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let (base_url, site_url) = extract_provider_endpoints(&existing);

            let (mut provider, chosen_model) = build_oioi_codex_provider(
                Some(&existing),
                &base_url,
                &site_url,
                &api_key,
                Some(&default_model),
                &default_model,
            )?;

            let (catalog_ids, changed) = apply_model_catalog_to_settings(
                &mut provider.settings_config,
                &chosen_model,
                catalog_models_input,
            )?;

            ProviderService::update(
                &app_state,
                AppType::Codex,
                Some(OIOI_MANAGED_PROVIDER_ID),
                provider,
            )
            .map_err(|e| e.to_string())?;

            if !preserve_active_provider {
                let current = ProviderService::current(&app_state, AppType::Codex)
                    .map_err(|e| e.to_string())?;
                if current != OIOI_MANAGED_PROVIDER_ID {
                    ProviderService::switch(&app_state, AppType::Codex, OIOI_MANAGED_PROVIDER_ID)
                        .map_err(|e| e.to_string())?;
                    let _ = app_handle.emit(
                        "provider-switched",
                        json!({
                            "appType": "codex",
                            "providerId": OIOI_MANAGED_PROVIDER_ID,
                        }),
                    );
                }
            }

            Ok((chosen_model, catalog_ids, changed))
        })
        .await
        .map_err(|e| format!("保存模型配置任务失败: {e}"))??;

    let mut routing_auto_enabled = false;
    let mut routing_exited = false;
    let mut routing_error = None;

    if request.enable_routing && !mode_before.is_proxy() {
        match crate::mode::controller::enter_with_route(
            state,
            &AppType::Codex,
            false,
            Some(OIOI_MANAGED_PROVIDER_ID),
        )
        .await
        {
            Ok(()) => {
                routing_auto_enabled = true;
                crate::tray::refresh_tray_menu(app);
            }
            Err(err) => {
                routing_error = Some(err);
            }
        }
    } else if request.exit_routing && mode_before.is_proxy() {
        match crate::mode::controller::exit(state, &AppType::Codex).await {
            Ok(()) => {
                let app_handle = app.clone();
                let app_state = state.clone();
                let switch_res = tokio::task::spawn_blocking(move || -> Result<(), String> {
                    let current = ProviderService::current(&app_state, AppType::Codex)
                        .map_err(|e| e.to_string())?;
                    if current != OIOI_MANAGED_PROVIDER_ID {
                        ProviderService::switch(
                            &app_state,
                            AppType::Codex,
                            OIOI_MANAGED_PROVIDER_ID,
                        )
                        .map_err(|e| e.to_string())?;
                        let _ = app_handle.emit(
                            "provider-switched",
                            json!({
                                "appType": "codex",
                                "providerId": OIOI_MANAGED_PROVIDER_ID,
                            }),
                        );
                    }
                    Ok(())
                })
                .await
                .map_err(|e| format!("切回托管直连配置失败: {e}"))?;

                if let Err(err) = switch_res {
                    routing_error = Some(err);
                } else {
                    routing_exited = true;
                }
                crate::tray::refresh_tray_menu(app);
            }
            Err(err) => {
                routing_error = Some(err);
            }
        }
    }

    let app_state = state.clone();
    let mode = tokio::task::spawn_blocking(move || {
        crate::mode::controller::app_mode_view(&app_state, &AppType::Codex)
            .map(|view| view.mode.to_string())
            .unwrap_or_else(|_| "direct".to_string())
    })
    .await
    .unwrap_or_else(|_| "direct".to_string());

    Ok(OiOiSaveModelConfigView {
        current_model: chosen_model,
        catalog_models: resulting_catalog_models,
        mode,
        routing_auto_enabled,
        routing_exited,
        routing_error,
        catalog_changed,
    })
}

pub async fn logout() -> Result<(), String> {
    let _guard = OIOI_SESSION_LOCK.lock().await;
    if let Some(session) = load_session_from_disk() {
        if let Ok(valid_origin) = normalize_oioi_origin(Some(&session.origin)) {
            if let Ok(client) = build_http_client() {
                let _ = client
                    .post(format!("{valid_origin}/api/codex/auth/logout"))
                    .bearer_auth(&session.access_token)
                    .json(&json!({}))
                    .send()
                    .await;
            }
        }
    }
    delete_session_from_disk();
    Ok(())
}

fn is_disallowed_payment_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || (v4.octets()[0] == 100 && (64..128).contains(&v4.octets()[1]))
        }
        IpAddr::V6(v6) => {
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || v6.is_unicast_link_local()
                || v6.is_unique_local()
        }
    }
}

fn validate_https_payment_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 4096 {
        return Err("支付链接长度无效".to_string());
    }
    let parsed = Url::parse(trimmed).map_err(|_| "支付链接格式无效".to_string())?;
    if parsed.scheme() != "https" || !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("仅支持打开不含凭据的 HTTPS 安全支付链接".to_string());
    }
    match parsed.host() {
        Some(Host::Domain(domain)) => {
            let lower = domain.trim_end_matches('.').to_ascii_lowercase();
            if lower.is_empty() || lower == "localhost" || lower.ends_with(".localhost") {
                return Err("支付链接主机名不受信任".to_string());
            }
        }
        Some(Host::Ipv4(v4)) if !is_disallowed_payment_ip(IpAddr::V4(v4)) => {}
        Some(Host::Ipv6(v6)) if !is_disallowed_payment_ip(IpAddr::V6(v6)) => {}
        _ => return Err("支付链接主机地址不受信任".to_string()),
    }
    Ok(parsed.to_string())
}

fn validate_codex_order_no(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > 64
        || !trimmed
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
    {
        return Err("订单号格式无效".to_string());
    }
    Ok(trimmed.to_string())
}

fn validate_codex_group_no(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > 64
        || !trimmed
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
    {
        return Err("拼团单号格式无效".to_string());
    }
    Ok(trimmed.to_string())
}

fn normalize_pay_channel(raw: Option<&str>) -> Result<String, String> {
    let normalized = raw.unwrap_or("").trim().to_ascii_lowercase();
    match normalized.as_str() {
        "" | "wxpay" => Ok("wxpay".to_string()),
        "alipay" => Ok("alipay".to_string()),
        _ => Err("不支持的支付方式，仅支持微信支付或支付宝".to_string()),
    }
}

fn normalize_checkout_mode(raw: Option<&str>) -> Result<String, String> {
    let normalized = raw.unwrap_or("").trim().to_ascii_lowercase();
    match normalized.as_str() {
        "" | "qrcode" => Ok("qrcode".to_string()),
        "redirect" => Ok("redirect".to_string()),
        _ => Err("不支持的收银模式".to_string()),
    }
}

fn validate_optional_payment_urls(payment_url: &str, pay_url: &str) -> Result<String, String> {
    let safe_payment_url = validate_https_payment_url(payment_url)?;
    if !pay_url.trim().is_empty() {
        let _ = validate_https_payment_url(pay_url)?;
    }
    Ok(safe_payment_url)
}

pub async fn open_payment_window(app: &AppHandle, url: String) -> Result<(), String> {
    let safe_url = validate_https_payment_url(&url)?;
    let parsed_url = Url::parse(&safe_url).map_err(|_| "支付链接格式无效".to_string())?;
    if let Some(existing) = app.get_webview_window(OIOI_PAYMENT_WINDOW_LABEL) {
        let _ = existing.destroy();
        for _ in 0..20 {
            if app.get_webview_window(OIOI_PAYMENT_WINDOW_LABEL).is_none() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    }

    let window = WebviewWindowBuilder::new(
        app,
        OIOI_PAYMENT_WINDOW_LABEL,
        WebviewUrl::External(parsed_url),
    )
    .title(format!("{} 安全收银台", crate::edition::APP_DISPLAY_NAME))
    .inner_size(OIOI_PAYMENT_WINDOW_WIDTH, OIOI_PAYMENT_WINDOW_HEIGHT)
    .min_inner_size(
        OIOI_PAYMENT_WINDOW_MIN_WIDTH,
        OIOI_PAYMENT_WINDOW_MIN_HEIGHT,
    )
    .center()
    .resizable(true)
    .maximizable(false)
    .minimizable(false)
    .focused(true)
    .incognito(true)
    .devtools(false)
    .on_navigation(|target| {
        if target.as_str() == "about:blank" {
            return true;
        }
        let allowed = validate_https_payment_url(target.as_str()).is_ok();
        if !allowed {
            log::warn!("已拦截内置支付窗口越界跳转: {}", target);
        }
        allowed
    })
    .on_new_window(|target, _features| {
        log::warn!("已拦截内置支付窗口弹窗请求: {}", target);
        tauri::webview::NewWindowResponse::Deny
    })
    .build()
    .map_err(|e| format!("创建内置支付窗口失败: {e}"))?;

    let _ = window.show();
    let _ = window.set_focus();
    Ok(())
}

pub fn close_payment_window(app: &AppHandle) -> bool {
    if let Some(window) = app.get_webview_window(OIOI_PAYMENT_WINDOW_LABEL) {
        let _ = window.destroy();
        focus_main_window_if_visible(app);
        return true;
    }
    false
}

pub async fn list_plans() -> Result<OiOiCodexPlansView, String> {
    let (client, session) = get_authed_session().await?;
    let url = format!("{}/api/codex/plans", session.origin);
    let resp = client
        .get(&url)
        .bearer_auth(&session.access_token)
        .send()
        .await
        .map_err(|e| format!("获取 Codex 订阅套餐列表失败: {e}"))?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("OiOi 登录已失效，请重新登录".to_string());
    }
    parse_oioi_response(resp).await
}

pub async fn create_order(
    plan_id: u64,
    pay_channel: Option<String>,
    checkout_mode: Option<String>,
) -> Result<OiOiCreateOrderView, String> {
    if plan_id == 0 {
        return Err("请选择有效的订阅套餐".to_string());
    }
    let channel = normalize_pay_channel(pay_channel.as_deref())?;
    let mode = normalize_checkout_mode(checkout_mode.as_deref())?;
    let (client, session) = get_authed_session().await?;
    let url = format!("{}/api/codex/orders", session.origin);
    let resp = client
        .post(&url)
        .bearer_auth(&session.access_token)
        .json(&json!({
            "planId": plan_id,
            "payChannel": channel,
            "checkoutMode": mode,
        }))
        .send()
        .await
        .map_err(|e| format!("创建订阅订单失败: {e}"))?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("OiOi 登录已失效，请重新登录".to_string());
    }
    let order: OiOiCreateOrderView = parse_oioi_response(resp).await?;
    let _ = validate_optional_payment_urls(&order.payment_url, &order.pay_url)?;
    Ok(order)
}

pub async fn open_payment_url(app: &AppHandle, url: String) -> Result<(), String> {
    let safe_url = validate_https_payment_url(&url)?;
    crate::host_open::open_url(app, &safe_url).map_err(|e| format!("打开支付页面失败: {e}"))
}

pub async fn create_desktop_zh_order(
    pay_channel: Option<String>,
    checkout_mode: Option<String>,
) -> Result<OiOiCreateOrderView, String> {
    let channel = normalize_pay_channel(pay_channel.as_deref())?;
    let mode = normalize_checkout_mode(checkout_mode.as_deref())?;
    let (client, session) = get_authed_session().await?;
    let url = format!("{}/api/codex/features/desktop-zh/order", session.origin);
    let resp = client
        .post(&url)
        .bearer_auth(&session.access_token)
        .json(&json!({
            "payChannel": channel,
            "checkoutMode": mode,
        }))
        .send()
        .await
        .map_err(|e| format!("创建免代理一键汉化解锁订单失败: {e}"))?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("OiOi 登录已失效，请重新登录".to_string());
    }
    let order: OiOiCreateOrderView = parse_oioi_response(resp).await?;
    let _ = validate_optional_payment_urls(&order.payment_url, &order.pay_url)?;
    Ok(order)
}

pub async fn order_pay_session(
    order_no: String,
    pay_channel: Option<String>,
    checkout_mode: Option<String>,
) -> Result<OiOiOrderPaySessionView, String> {
    let clean_no = validate_codex_order_no(&order_no)?;
    let channel = normalize_pay_channel(pay_channel.as_deref())?;
    let mode = normalize_checkout_mode(checkout_mode.as_deref())?;
    let (client, session) = get_authed_session().await?;
    let url = format!(
        "{}/api/codex/orders/{}/pay-session",
        session.origin, clean_no
    );
    let resp = client
        .post(&url)
        .bearer_auth(&session.access_token)
        .json(&json!({
            "payChannel": channel,
            "checkoutMode": mode,
        }))
        .send()
        .await
        .map_err(|e| format!("获取支付二维码失败: {e}"))?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("OiOi 登录已失效，请重新登录".to_string());
    }
    let view: OiOiOrderPaySessionView = parse_oioi_response(resp).await?;
    if !view.payment_url.trim().is_empty() || !view.pay_url.trim().is_empty() {
        let _ = validate_optional_payment_urls(
            if view.payment_url.trim().is_empty() {
                &view.pay_url
            } else {
                &view.payment_url
            },
            &view.pay_url,
        )?;
    }
    Ok(view)
}

pub async fn create_group_buy(
    plan_id: u64,
    pay_channel: Option<String>,
    checkout_mode: Option<String>,
) -> Result<OiOiGroupBuyCheckoutView, String> {
    if plan_id == 0 {
        return Err("请选择有效的拼团订阅套餐".to_string());
    }
    let channel = normalize_pay_channel(pay_channel.as_deref())?;
    let mode = normalize_checkout_mode(checkout_mode.as_deref())?;
    let (client, session) = get_authed_session().await?;
    let url = format!("{}/api/codex/group-buys", session.origin);
    let resp = client
        .post(&url)
        .bearer_auth(&session.access_token)
        .json(&json!({
            "planId": plan_id,
            "payChannel": channel,
            "checkoutMode": mode,
        }))
        .send()
        .await
        .map_err(|e| format!("发起拼团失败: {e}"))?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("OiOi 登录已失效，请重新登录".to_string());
    }
    let view: OiOiGroupBuyCheckoutView = parse_oioi_response(resp).await?;
    let _ = validate_optional_payment_urls(&view.payment_url, &view.pay_url)?;
    Ok(view)
}

pub async fn list_group_buys() -> Result<Vec<OiOiGroupBuyView>, String> {
    let (client, session) = get_authed_session().await?;
    let url = format!("{}/api/codex/group-buys", session.origin);
    let resp = client
        .get(&url)
        .bearer_auth(&session.access_token)
        .send()
        .await
        .map_err(|e| format!("读取拼团记录失败: {e}"))?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("OiOi 登录已失效，请重新登录".to_string());
    }
    let data: OiOiListGroupBuysResponse = parse_oioi_response(resp).await?;
    Ok(data.items)
}

pub async fn get_group_buy(group_no: String) -> Result<OiOiGroupBuyView, String> {
    let clean_no = validate_codex_group_no(&group_no)?;
    let (client, session) = get_authed_session().await?;
    let url = format!("{}/api/codex/group-buys/{}", session.origin, clean_no);
    let resp = client
        .get(&url)
        .bearer_auth(&session.access_token)
        .send()
        .await
        .map_err(|e| format!("读取拼团详情失败: {e}"))?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("OiOi 登录已失效，请重新登录".to_string());
    }
    let data: OiOiGetGroupBuyResponse = parse_oioi_response(resp).await?;
    Ok(data.group_buy)
}

pub async fn lookup_group_buy_user(query: String) -> Result<OiOiGroupBuyUserSummary, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() || trimmed.chars().count() > 64 {
        return Err("请输入有效的用户 ID 或用户名".to_string());
    }
    let (client, session) = get_authed_session().await?;
    let base = format!("{}/api/codex/group-buys/lookup-user", session.origin);
    let url = Url::parse_with_params(&base, &[("query", trimmed)])
        .map_err(|_| "查询参数无效".to_string())?;
    let resp = client
        .get(url)
        .bearer_auth(&session.access_token)
        .send()
        .await
        .map_err(|e| format!("查询目标用户失败: {e}"))?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("OiOi 登录已失效，请重新登录".to_string());
    }
    parse_oioi_response(resp).await
}

pub async fn invite_group_buy_user(
    group_no: String,
    target_user_id: u64,
) -> Result<OiOiGroupBuyInviteResult, String> {
    let clean_no = validate_codex_group_no(&group_no)?;
    if target_user_id == 0 {
        return Err("请选择有效的受邀目标用户".to_string());
    }
    let (client, session) = get_authed_session().await?;
    let url = format!(
        "{}/api/codex/group-buys/{}/invite",
        session.origin, clean_no
    );
    let resp = client
        .post(&url)
        .bearer_auth(&session.access_token)
        .json(&json!({ "targetUserId": target_user_id }))
        .send()
        .await
        .map_err(|e| format!("发送拼团邀请失败: {e}"))?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("OiOi 登录已失效，请重新登录".to_string());
    }
    parse_oioi_response(resp).await
}

pub async fn cancel_group_buy(group_no: String) -> Result<OiOiGroupBuyView, String> {
    let clean_no = validate_codex_group_no(&group_no)?;
    let (client, session) = get_authed_session().await?;
    let url = format!(
        "{}/api/codex/group-buys/{}/cancel",
        session.origin, clean_no
    );
    let resp = client
        .post(&url)
        .bearer_auth(&session.access_token)
        .json(&json!({}))
        .send()
        .await
        .map_err(|e| format!("取消拼团失败: {e}"))?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("OiOi 登录已失效，请重新登录".to_string());
    }
    let data: OiOiGetGroupBuyResponse = parse_oioi_response(resp).await?;
    Ok(data.group_buy)
}

pub async fn join_group_buy_order(
    group_no: String,
    pay_channel: Option<String>,
    checkout_mode: Option<String>,
) -> Result<OiOiGroupBuyCheckoutView, String> {
    let clean_no = validate_codex_group_no(&group_no)?;
    let channel = normalize_pay_channel(pay_channel.as_deref())?;
    let mode = normalize_checkout_mode(checkout_mode.as_deref())?;
    let (client, session) = get_authed_session().await?;
    let url = format!(
        "{}/api/codex/group-buys/{}/join-order",
        session.origin, clean_no
    );
    let resp = client
        .post(&url)
        .bearer_auth(&session.access_token)
        .json(&json!({
            "payChannel": channel,
            "checkoutMode": mode,
        }))
        .send()
        .await
        .map_err(|e| format!("创建参团支付订单失败: {e}"))?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("OiOi 登录已失效，请重新登录".to_string());
    }
    let view: OiOiGroupBuyCheckoutView = parse_oioi_response(resp).await?;
    let _ = validate_optional_payment_urls(&view.payment_url, &view.pay_url)?;
    Ok(view)
}

pub async fn submit_group_buy_refund_ticket(
    group_no: String,
    note: Option<String>,
) -> Result<OiOiGroupBuyRefundTicketResult, String> {
    let clean_no = validate_codex_group_no(&group_no)?;
    let clean_note = note
        .unwrap_or_default()
        .trim()
        .chars()
        .take(300)
        .collect::<String>();
    let (client, session) = get_authed_session().await?;
    let url = format!(
        "{}/api/codex/group-buys/{}/refund-ticket",
        session.origin, clean_no
    );
    let resp = client
        .post(&url)
        .bearer_auth(&session.access_token)
        .json(&json!({ "note": clean_note }))
        .send()
        .await
        .map_err(|e| format!("提交拼团退费工单失败: {e}"))?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("OiOi 登录已失效，请重新登录".to_string());
    }
    parse_oioi_response(resp).await
}

pub async fn get_order(order_no: String) -> Result<OiOiCodexOrderView, String> {
    let clean_no = validate_codex_order_no(&order_no)?;
    let (client, session) = get_authed_session().await?;
    let url = format!("{}/api/codex/orders/{}", session.origin, clean_no);
    let resp = client
        .get(&url)
        .bearer_auth(&session.access_token)
        .send()
        .await
        .map_err(|e| format!("查询订单状态失败: {e}"))?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("OiOi 登录已失效，请重新登录".to_string());
    }
    let mut data: OiOiGetOrderResponse = parse_oioi_response(resp).await?;
    if let Some(ref entitlement) = data.desktop_zh_entitlement {
        persist_desktop_zh_entitlement(entitlement).await;
    }
    data.order.balance = data.balance;
    data.order.subscription = data.subscription;
    data.order.desktop_zh_entitlement = data.desktop_zh_entitlement;
    Ok(data.order)
}

pub async fn list_orders() -> Result<Vec<OiOiCodexOrderView>, String> {
    let (client, session) = get_authed_session().await?;
    let url = format!("{}/api/codex/orders", session.origin);
    let resp = client
        .get(&url)
        .bearer_auth(&session.access_token)
        .send()
        .await
        .map_err(|e| format!("读取订阅记录失败: {e}"))?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("OiOi 登录已失效，请重新登录".to_string());
    }
    let data: OiOiListOrdersResponse = parse_oioi_response(resp).await?;
    Ok(data.items)
}

pub fn normalize_redeem_code_input(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("请输入激活码".to_string());
    }
    if trimmed.chars().count() > 64 {
        return Err("激活码格式不正确".to_string());
    }
    Ok(trimmed.to_string())
}

pub async fn redeem_code(code: String) -> Result<OiOiRedeemCodeView, String> {
    let normalized = normalize_redeem_code_input(&code)?;
    let (client, session) = get_authed_session().await?;
    let url = format!("{}/api/codex/redeem", session.origin);
    let resp = client
        .post(&url)
        .bearer_auth(&session.access_token)
        .json(&json!({ "code": normalized }))
        .send()
        .await
        .map_err(|e| format!("兑换激活码失败: {e}"))?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("登录状态已失效，请重新登录".to_string());
    }
    parse_oioi_response(resp).await
}

pub async fn list_redemptions() -> Result<Vec<OiOiRedemptionHistoryItem>, String> {
    let (client, session) = get_authed_session().await?;
    let url = format!("{}/api/codex/redemptions", session.origin);
    let resp = client
        .get(&url)
        .bearer_auth(&session.access_token)
        .send()
        .await
        .map_err(|e| format!("读取兑换记录失败: {e}"))?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("登录状态已失效，请重新登录".to_string());
    }
    let data: OiOiListRedemptionsResponse = parse_oioi_response(resp).await?;
    Ok(data.items)
}

pub fn validate_portal_ticket_input(
    category: &str,
    content: &str,
) -> Result<(String, String), String> {
    let trimmed_category = category.trim();
    let normalized_category = if trimmed_category.is_empty() {
        "other"
    } else {
        trimmed_category
    };
    if !ALLOWED_PORTAL_TICKET_CATEGORIES.contains(&normalized_category) {
        return Err("请选择有效的工单分类".to_string());
    }
    let trimmed_content = content.trim();
    let len = trimmed_content.chars().count();
    if !(PORTAL_TICKET_MIN_CHARS..=PORTAL_TICKET_MAX_CHARS).contains(&len) {
        return Err(format!(
            "工单描述长度需在 {PORTAL_TICKET_MIN_CHARS} 至 {PORTAL_TICKET_MAX_CHARS} 字之间"
        ));
    }
    Ok((normalized_category.to_string(), trimmed_content.to_string()))
}

pub async fn get_portal_inbox() -> Result<OiOiPortalInboxView, String> {
    let (client, session) = get_authed_session().await?;
    let url = format!("{}/api/codex/portal/inbox", session.origin);
    let resp = client
        .get(&url)
        .bearer_auth(&session.access_token)
        .send()
        .await
        .map_err(|e| format!("读取工单与站内信失败: {e}"))?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("OiOi 登录已失效，请重新登录".to_string());
    }
    let data: OiOiPortalInboxResponse = parse_oioi_response(resp).await?;
    Ok(OiOiPortalInboxView {
        origin: session.origin,
        unread_count: data.unread_count,
        email: data.email,
        email_verified: data.email_verified,
        tickets: data.tickets,
        broadcasts: data.broadcasts,
        group_invites: data.group_invites,
        group_expired_notices: data.group_expired_notices,
    })
}

fn resolve_portal_invite_url(raw_invite_url: &str, invite_code: &str) -> String {
    let trimmed_url = raw_invite_url.trim();
    if !trimmed_url.is_empty() {
        return trimmed_url.to_string();
    }
    let trimmed_code = invite_code.trim();
    if trimmed_code.is_empty() {
        return String::new();
    }
    match Url::parse(DEFAULT_OIOI_HOME_ORIGIN) {
        Ok(mut url) => {
            url.set_path("/");
            url.query_pairs_mut().append_pair("ref", trimmed_code);
            url.to_string()
        }
        Err(_) => String::new(),
    }
}

pub async fn get_portal_invites() -> Result<OiOiPortalInvitesView, String> {
    let (client, session) = get_authed_session().await?;
    let url = format!("{}/api/codex/portal/invites", session.origin);
    let resp = client
        .get(&url)
        .bearer_auth(&session.access_token)
        .send()
        .await
        .map_err(|e| format!("读取邀请信息与返利记录失败: {e}"))?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("OiOi 登录已失效，请重新登录".to_string());
    }
    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Err("服务端尚未开放客户端邀请信息接口，请升级服务端后重试".to_string());
    }
    let data: OiOiPortalInvitesResponse = parse_oioi_response(resp).await?;
    let invite_code = data.invite_code.trim().to_string();
    let invite_url = resolve_portal_invite_url(&data.invite_url, &invite_code);
    Ok(OiOiPortalInvitesView {
        origin: session.origin,
        invite_code,
        invite_url,
        commission_rate_bps: data.commission_rate_bps,
        commission_recharge_limit: data.commission_recharge_limit,
        invitee_count: data.invitee_count,
        rebate_balance_fen: data.rebate_balance_fen,
        total_earned_fen: data.total_earned_fen,
        cash_payout_ratio_bps: data.cash_payout_ratio_bps,
        cash_payout_preview_fen: data.cash_payout_preview_fen,
        records: data.records,
    })
}

pub async fn create_portal_ticket(
    category: String,
    content: String,
) -> Result<OiOiPortalTicket, String> {
    let (normalized_category, trimmed_content) = validate_portal_ticket_input(&category, &content)?;
    let (client, session) = get_authed_session().await?;
    let url = format!("{}/api/codex/portal/tickets", session.origin);
    let resp = client
        .post(&url)
        .bearer_auth(&session.access_token)
        .json(&json!({
            "category": normalized_category,
            "content": trimmed_content,
        }))
        .send()
        .await
        .map_err(|e| format!("提交工单失败: {e}"))?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("OiOi 登录已失效，请重新登录".to_string());
    }
    match parse_oioi_response_with_error::<OiOiCreateTicketResponse>(resp).await {
        Ok(res) => Ok(res.ticket),
        Err(err) if err.code.as_deref() == Some("email_verification_required") => Err(format!(
            "{EMAIL_VERIFICATION_REQUIRED_PREFIX}{}",
            err.message
        )),
        Err(err) => Err(err.message),
    }
}

pub async fn mark_portal_inbox_read() -> Result<OiOiMarkInboxReadView, String> {
    let (client, session) = get_authed_session().await?;
    let url = format!("{}/api/codex/portal/inbox/read", session.origin);
    let resp = client
        .post(&url)
        .bearer_auth(&session.access_token)
        .json(&json!({}))
        .send()
        .await
        .map_err(|e| format!("标记工单与站内信已读失败: {e}"))?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        delete_session_from_disk();
        return Err("OiOi 登录已失效，请重新登录".to_string());
    }
    parse_oioi_response(resp).await
}

pub fn parse_node_major(version: &str) -> Option<u64> {
    let trimmed = version.trim().trim_start_matches(['v', 'V']);
    let head = trimmed.split('.').next()?.trim();
    if head.is_empty() {
        return None;
    }
    head.parse::<u64>().ok()
}

fn check_codex_live_config_blocking(state: &AppState) -> OiOiCodexConfigCheck {
    let config_path = crate::codex_config::get_codex_config_path();
    let auth_path = crate::codex_config::get_codex_auth_path();
    let config_toml_exists = config_path.is_file();
    let auth_json_exists = auth_path.is_file();

    let mut config_toml_valid = false;
    let mut base_url = None;
    let mut model = None;
    let mut errors: Vec<String> = Vec::new();

    if config_toml_exists {
        match std::fs::read_to_string(&config_path) {
            Ok(toml_text) => {
                if let Err(err) = crate::codex_config::validate_config_toml(&toml_text) {
                    errors.push(format!("config.toml 校验失败: {err}"));
                } else {
                    config_toml_valid = true;
                }
                base_url = crate::codex_config::extract_codex_base_url(&toml_text);
                if let Ok(doc) = toml_text.parse::<DocumentMut>() {
                    model = doc
                        .get("model")
                        .and_then(|item| item.as_str())
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty());
                }
            }
            Err(err) => errors.push(format!("读取 config.toml 失败: {err}")),
        }
    }

    let mut has_api_key = false;
    let mut masked_api_key = String::new();
    let mut key_is_placeholder = false;
    if auth_json_exists {
        match std::fs::read_to_string(&auth_path) {
            Ok(raw) => match serde_json::from_str::<Value>(&raw) {
                Ok(parsed) => {
                    if let Some(key) = parsed
                        .get("OPENAI_API_KEY")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|k| !k.is_empty())
                    {
                        if is_proxy_placeholder_key(key) {
                            key_is_placeholder = true;
                        } else {
                            has_api_key = true;
                            masked_api_key = mask_api_key(key);
                        }
                    }
                }
                Err(err) => errors.push(format!("auth.json 格式无效: {err}")),
            },
            Err(err) => errors.push(format!("读取 auth.json 失败: {err}")),
        }
    }

    let is_oioi_managed_active = crate::mode::current::provider_in_use(&state.db, &AppType::Codex)
        .ok()
        .flatten()
        .map(|provider| provider.id == OIOI_MANAGED_PROVIDER_ID)
        .unwrap_or_else(|| {
            ProviderService::current(state, AppType::Codex)
                .map(|id| id == OIOI_MANAGED_PROVIDER_ID)
                .unwrap_or(false)
        });

    if crate::mode::current::is_proxy(&AppType::Codex) && is_oioi_managed_active {
        let needs_base = base_url.as_deref().is_none_or(is_loopback_gateway_url);
        let needs_key = !has_api_key || key_is_placeholder;
        if needs_base || needs_key {
            if let Ok(Some(provider)) = state
                .db
                .get_provider_by_id(OIOI_MANAGED_PROVIDER_ID, &AppType::Codex)
            {
                if needs_base {
                    if let Some(real_url) = provider
                        .settings_config
                        .get("config")
                        .and_then(Value::as_str)
                        .and_then(crate::codex_config::extract_codex_base_url)
                    {
                        base_url = Some(real_url);
                    }
                }
                if needs_key {
                    if let Some(real_key) = provider
                        .settings_config
                        .pointer("/auth/OPENAI_API_KEY")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|k| !k.is_empty() && !is_proxy_placeholder_key(k))
                    {
                        has_api_key = true;
                        masked_api_key = mask_api_key(real_key);
                    }
                }
            }
        }
    }

    OiOiCodexConfigCheck {
        config_toml_exists,
        config_toml_valid,
        auth_json_exists,
        has_api_key,
        masked_api_key,
        base_url,
        model,
        is_oioi_managed_active,
        config_path: config_path.to_string_lossy().into_owned(),
        auth_path: auth_path.to_string_lossy().into_owned(),
        error: if errors.is_empty() {
            None
        } else {
            Some(errors.join("；"))
        },
    }
}

#[cfg(any(target_os = "macos", target_os = "windows", test))]
fn run_probe_command_with_timeout(
    cmd: &mut std::process::Command,
    timeout: Duration,
) -> Result<std::process::Output, String> {
    use std::io::Read;
    use std::process::Stdio;

    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd.spawn().map_err(|e| format!("启动探测进程失败: {e}"))?;
    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();

    let stdout_handle = stdout_pipe.map(|mut pipe| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe.read_to_end(&mut buf);
            buf
        })
    });
    let stderr_handle = stderr_pipe.map(|mut pipe| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe.read_to_end(&mut buf);
            buf
        })
    });

    let deadline = std::time::Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                if std::time::Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("探测命令执行超时".to_string());
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(err) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("等待探测进程失败: {err}"));
            }
        }
    };

    let stdout = stdout_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();
    let stderr = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();
    Ok(std::process::Output {
        status,
        stdout,
        stderr,
    })
}

#[cfg(any(target_os = "macos", test))]
fn parse_macos_info_plist_json(
    raw: &str,
    app_path: &Path,
    has_bundled_codex_binary: bool,
) -> Option<OiOiDesktopAppStatus> {
    let parsed: Value = serde_json::from_str(raw).ok()?;
    let bundle_id = parsed
        .get("CFBundleIdentifier")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let version = parsed
        .get("CFBundleShortVersionString")
        .or_else(|| parsed.get("CFBundleVersion"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let app_name = parsed
        .get("CFBundleDisplayName")
        .or_else(|| parsed.get("CFBundleName"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            app_path
                .file_stem()
                .and_then(|s| s.to_str())
                .map(str::to_string)
        });
    let has_bundled_codex =
        has_bundled_codex_binary || matches!(bundle_id.as_deref(), Some("com.openai.codex"));
    let path_str = app_path.to_string_lossy().into_owned();
    Some(OiOiDesktopAppStatus {
        installed: true,
        supported: true,
        app_name,
        version,
        bundle_id,
        path: Some(path_str.clone()),
        has_bundled_codex,
        launch_target: Some(path_str),
        error: None,
    })
}

#[cfg(any(target_os = "windows", test))]
fn deserialize_string_or_null<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(Option::<String>::deserialize(deserializer)?.unwrap_or_default())
}

#[cfg(any(target_os = "windows", test))]
fn deserialize_bool_or_null<'de, D>(deserializer: D) -> Result<bool, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(Option::<bool>::deserialize(deserializer)?.unwrap_or(false))
}

#[cfg(any(target_os = "windows", test))]
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "PascalCase")]
struct WindowsAppxCandidate {
    #[serde(default, deserialize_with = "deserialize_string_or_null")]
    name: String,
    #[serde(default, deserialize_with = "deserialize_string_or_null")]
    version: String,
    #[serde(default, deserialize_with = "deserialize_string_or_null")]
    install_location: String,
    #[serde(default, deserialize_with = "deserialize_string_or_null")]
    package_family_name: String,
    #[serde(default, deserialize_with = "deserialize_bool_or_null")]
    is_framework: bool,
    #[serde(default, deserialize_with = "deserialize_bool_or_null")]
    is_resource_package: bool,
    #[serde(default, deserialize_with = "deserialize_bool_or_null")]
    is_bundle: bool,
}

#[cfg(any(target_os = "windows", test))]
fn is_non_launchable_openai_appx_name(name: &str) -> bool {
    let lower = name.trim().to_ascii_lowercase();
    if !(lower.starts_with("openai.codex") || lower.starts_with("openai.chatgpt")) {
        return true;
    }
    const EXCLUDED_KEYWORDS: &[&str] = &[
        "runtime",
        "sandbox",
        "framework",
        "resource",
        "helper",
        "updater",
        "service",
        "extension",
        "stub",
    ];
    EXCLUDED_KEYWORDS.iter().any(|kw| lower.contains(kw))
}

#[cfg(any(target_os = "windows", test))]
fn is_eligible_windows_appx_candidate(item: &WindowsAppxCandidate) -> bool {
    !item.name.trim().is_empty()
        && !item.is_framework
        && !item.is_resource_package
        && !item.is_bundle
        && !is_non_launchable_openai_appx_name(&item.name)
}

#[cfg(any(target_os = "windows", test))]
fn parse_windows_package_version(version: &str) -> Vec<u64> {
    version
        .trim()
        .split('.')
        .map(|part| part.trim().parse::<u64>().unwrap_or(0))
        .collect()
}

#[cfg(any(target_os = "windows", test))]
type WindowsAppxPriorityKey = (u8, bool, bool, Vec<u64>);

#[cfg(any(target_os = "windows", test))]
fn build_windows_appx_status(
    item: &WindowsAppxCandidate,
) -> Option<(WindowsAppxPriorityKey, OiOiDesktopAppStatus)> {
    if !is_eligible_windows_appx_candidate(item) {
        return None;
    }

    let name_trimmed = item.name.trim();
    let name_lower = name_trimmed.to_ascii_lowercase();
    let install_loc = item.install_location.trim();
    let install_dir = PathBuf::from(install_loc);
    let install_dir_exists = !install_loc.is_empty() && install_dir.exists();

    let exe_path = if !install_loc.is_empty() {
        [
            ["app", "ChatGPT.exe"].as_slice(),
            ["ChatGPT.exe"].as_slice(),
            ["app", "Codex.exe"].as_slice(),
            ["Codex.exe"].as_slice(),
        ]
        .iter()
        .map(|parts| parts.iter().fold(install_dir.clone(), |acc, p| acc.join(p)))
        .find(|p| p.is_file())
    } else {
        None
    };

    let has_codex = (!install_loc.is_empty()
        && [
            ["app", "resources", "codex.exe"].as_slice(),
            ["resources", "codex.exe"].as_slice(),
            ["codex.exe"].as_slice(),
        ]
        .iter()
        .any(|parts| {
            parts
                .iter()
                .fold(install_dir.clone(), |acc, p| acc.join(p))
                .is_file()
        }))
        || name_lower.starts_with("openai.codex");

    let mut manifest_app_id: Option<String> = None;
    if !install_loc.is_empty() {
        let manifest_path = install_dir.join("AppxManifest.xml");
        if let Ok(xml) = std::fs::read_to_string(&manifest_path) {
            if xml
                .to_ascii_lowercase()
                .contains("<framework>true</framework>")
            {
                return None;
            }
            manifest_app_id = crate::codex_desktop_zh::extract_app_id_from_appx_manifest(&xml);
            if manifest_app_id.is_none() && exe_path.is_none() {
                return None;
            }
        }
    }

    let family = item.package_family_name.trim();
    let app_id = manifest_app_id.as_deref().unwrap_or("App");
    let launch_target = if !family.is_empty() {
        let target = format!("shell:AppsFolder\\{family}!{app_id}");
        if is_safe_windows_apps_folder_target(&target) {
            Some(target)
        } else {
            exe_path.as_ref().map(|p| p.to_string_lossy().into_owned())
        }
    } else {
        exe_path.as_ref().map(|p| p.to_string_lossy().into_owned())
    };
    if launch_target.is_none() && !install_dir_exists {
        return None;
    }

    let app_name = if name_lower.starts_with("openai.codex") {
        "Codex".to_string()
    } else {
        "ChatGPT".to_string()
    };

    let tier: u8 = if matches!(
        name_lower.as_str(),
        "openai.codex" | "openai.codex-desktop" | "openai.codexdesktop"
    ) {
        5
    } else if matches!(
        name_lower.as_str(),
        "openai.chatgpt-desktop" | "openai.chatgpt"
    ) && has_codex
    {
        4
    } else if name_lower.starts_with("openai.codex") {
        3
    } else if matches!(
        name_lower.as_str(),
        "openai.chatgpt-desktop" | "openai.chatgpt"
    ) {
        2
    } else {
        1
    };

    let score = (
        tier,
        manifest_app_id.is_some() || exe_path.is_some(),
        install_dir_exists,
        parse_windows_package_version(&item.version),
    );
    let status = OiOiDesktopAppStatus {
        installed: true,
        supported: true,
        app_name: Some(app_name),
        version: Some(item.version.trim().to_string()).filter(|s| !s.is_empty()),
        bundle_id: Some(name_trimmed.to_string()).filter(|s| !s.is_empty()),
        path: (!install_loc.is_empty()).then(|| install_loc.to_string()),
        has_bundled_codex: has_codex,
        launch_target,
        error: None,
    };
    Some((score, status))
}

#[cfg(any(target_os = "windows", test))]
fn select_best_windows_appx_status(
    candidates: Vec<WindowsAppxCandidate>,
) -> Option<OiOiDesktopAppStatus> {
    candidates
        .iter()
        .filter_map(build_windows_appx_status)
        .max_by(|(a, _), (b, _)| a.cmp(b))
        .map(|(_, status)| status)
}

#[cfg(any(target_os = "windows", test))]
fn parse_windows_appx_json(raw: &str) -> Vec<WindowsAppxCandidate> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "null" {
        return Vec::new();
    }
    if let Ok(list) = serde_json::from_str::<Vec<WindowsAppxCandidate>>(trimmed) {
        return list
            .into_iter()
            .filter(|item| !item.name.trim().is_empty())
            .collect();
    }
    if let Ok(single) = serde_json::from_str::<WindowsAppxCandidate>(trimmed) {
        if !single.name.trim().is_empty() {
            return vec![single];
        }
    }
    Vec::new()
}

#[cfg(any(target_os = "windows", test))]
fn is_safe_windows_apps_folder_target(target: &str) -> bool {
    let Some(rest) = target.strip_prefix("shell:AppsFolder\\") else {
        return false;
    };
    !rest.is_empty()
        && rest.len() <= 256
        && rest
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-' | '!'))
}

#[cfg(target_os = "macos")]
fn inspect_macos_app_bundle(app_path: &Path) -> Option<OiOiDesktopAppStatus> {
    if !app_path.is_dir() {
        return None;
    }
    let plist_path = app_path.join("Contents/Info.plist");
    if !plist_path.is_file() {
        return None;
    }
    let mut cmd = std::process::Command::new("/usr/bin/plutil");
    cmd.args(["-convert", "json", "-o", "-"]).arg(&plist_path);
    let output = run_probe_command_with_timeout(&mut cmd, Duration::from_secs(3)).ok()?;
    if !output.status.success() {
        return None;
    }
    let raw = String::from_utf8_lossy(&output.stdout);
    let has_bundled_codex = app_path.join("Contents/Resources/codex").exists()
        || app_path.join("Contents/Resources/codex-cli").exists();
    let status = parse_macos_info_plist_json(&raw, app_path, has_bundled_codex)?;
    let matches_openai_app = matches!(
        status.bundle_id.as_deref(),
        Some("com.openai.codex" | "com.openai.chat")
    ) || matches!(
        app_path.file_name().and_then(|s| s.to_str()),
        Some("ChatGPT.app" | "Codex.app")
    );
    if matches_openai_app {
        Some(status)
    } else {
        None
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn probe_desktop_app_blocking() -> OiOiDesktopAppStatus {
    let mut candidates: Vec<PathBuf> = vec![
        PathBuf::from("/Applications/ChatGPT.app"),
        PathBuf::from("/Applications/Codex.app"),
    ];
    if let Some(home) = dirs::home_dir() {
        let user_apps = home.join("Applications");
        candidates.push(user_apps.join("ChatGPT.app"));
        candidates.push(user_apps.join("Codex.app"));
    }

    let mut fallback: Option<OiOiDesktopAppStatus> = None;
    let mut seen = std::collections::HashSet::new();

    for path in &candidates {
        if !seen.insert(path.clone()) {
            continue;
        }
        if let Some(found) = inspect_macos_app_bundle(path) {
            if found.has_bundled_codex {
                return found;
            }
            if fallback.is_none() {
                fallback = Some(found);
            }
        }
    }

    let mut md_cmd = std::process::Command::new("/usr/bin/mdfind");
    md_cmd.arg("kMDItemCFBundleIdentifier == 'com.openai.codex' || kMDItemCFBundleIdentifier == 'com.openai.chat'");
    if let Ok(output) = run_probe_command_with_timeout(&mut md_cmd, Duration::from_secs(3)) {
        if output.status.success() {
            let stdout = String::from_utf8_lossy(&output.stdout);
            for line in stdout.lines().map(str::trim).filter(|l| !l.is_empty()) {
                let p = PathBuf::from(line);
                if !seen.insert(p.clone()) {
                    continue;
                }
                if let Some(found) = inspect_macos_app_bundle(&p) {
                    if found.has_bundled_codex {
                        return found;
                    }
                    if fallback.is_none() {
                        fallback = Some(found);
                    }
                }
            }
        }
    }

    fallback.unwrap_or(OiOiDesktopAppStatus {
        installed: false,
        supported: true,
        ..Default::default()
    })
}

#[cfg(target_os = "windows")]
pub(crate) fn probe_desktop_app_blocking() -> OiOiDesktopAppStatus {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let mut cmd = std::process::Command::new("powershell.exe");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Get-AppxPackage | Where-Object { ($_.Name -like 'OpenAI.Codex*' -or $_.Name -like 'OpenAI.ChatGPT*') -and -not $_.IsFramework -and -not $_.IsResourcePackage -and -not $_.IsBundle } | Select-Object Name,Version,InstallLocation,PackageFamilyName,IsFramework,IsResourcePackage,IsBundle | ConvertTo-Json -Compress",
    ])
    .creation_flags(CREATE_NO_WINDOW);

    if let Ok(output) = run_probe_command_with_timeout(&mut cmd, Duration::from_secs(5)) {
        if output.status.success() {
            let raw = String::from_utf8_lossy(&output.stdout);
            if let Some(status) = select_best_windows_appx_status(parse_windows_appx_json(&raw)) {
                return status;
            }
        }
    }

    let mut standalone_exes: Vec<PathBuf> = Vec::new();
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        let base = PathBuf::from(local_app_data).join("Programs");
        standalone_exes.push(base.join("ChatGPT").join("ChatGPT.exe"));
        standalone_exes.push(base.join("Codex").join("Codex.exe"));
    }
    if let Ok(prog_files) = std::env::var("ProgramFiles") {
        let base = PathBuf::from(prog_files).join("OpenAI");
        standalone_exes.push(base.join("ChatGPT").join("ChatGPT.exe"));
        standalone_exes.push(base.join("Codex").join("Codex.exe"));
    }

    for exe in standalone_exes {
        if exe.is_file() {
            let parent = exe.parent();
            let has_codex = parent
                .map(|dir| {
                    ["resources\\codex.exe", "codex.exe"]
                        .iter()
                        .any(|rel| dir.join(rel).is_file())
                })
                .unwrap_or(false)
                || exe
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .is_some_and(|n| n.eq_ignore_ascii_case("Codex"));
            let app_name = exe
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("ChatGPT")
                .to_string();
            let exe_str = exe.to_string_lossy().into_owned();
            return OiOiDesktopAppStatus {
                installed: true,
                supported: true,
                app_name: Some(app_name),
                version: None,
                bundle_id: None,
                path: Some(exe_str.clone()),
                has_bundled_codex: has_codex,
                launch_target: Some(exe_str),
                error: None,
            };
        }
    }

    OiOiDesktopAppStatus {
        installed: false,
        supported: true,
        ..Default::default()
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub(crate) fn probe_desktop_app_blocking() -> OiOiDesktopAppStatus {
    OiOiDesktopAppStatus {
        installed: false,
        supported: false,
        ..Default::default()
    }
}

const STALE_MODEL_CONFIG_RESTART_MESSAGE_NORMAL: &str = "检测到 Codex 模型或模式配置已更新，需要先关闭并重新启动客户端才能加载最新模型列表。\n\n请确认已保存客户端中未提交的内容后再继续。";

fn launch_desktop_app_normal_blocking(status: &OiOiDesktopAppStatus) -> Result<String, String> {
    if !status.supported {
        return Err("当前操作系统暂不支持启动 ChatGPT 桌面软件".to_string());
    }
    let Some(target) = status
        .launch_target
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return Err(format!(
            "{DESKTOP_APP_NOT_INSTALLED_PREFIX}未检测到已安装的 ChatGPT 客户端，请先前往「环境体检」安装"
        ));
    };
    let label = status
        .app_name
        .clone()
        .unwrap_or_else(|| "ChatGPT".to_string());

    #[cfg(target_os = "macos")]
    {
        let bundle = Path::new(target);
        if !bundle.is_dir() {
            return Err(format!("未找到客户端路径: {target}"));
        }
        let status_code = std::process::Command::new("/usr/bin/open")
            .arg("-a")
            .arg(bundle)
            .status()
            .map_err(|e| format!("启动 {label} 失败: {e}"))?;
        if !status_code.success() {
            return Err(format!(
                "启动 {label} 失败 (退出码 {:?})",
                status_code.code()
            ));
        }
        Ok(label)
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        if target.starts_with("shell:AppsFolder\\") {
            if !is_safe_windows_apps_folder_target(target) {
                return Err("客户端启动目标无效".to_string());
            }
            std::process::Command::new("explorer.exe")
                .arg(target)
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .map_err(|e| format!("启动 {label} 失败: {e}"))?;
            return Ok(label);
        }
        let exe_path = Path::new(target);
        if !exe_path.is_file() {
            return Err(format!("未找到可执行客户端: {target}"));
        }
        std::process::Command::new(exe_path)
            .spawn()
            .map_err(|e| format!("启动 {label} 失败: {e}"))?;
        Ok(label)
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (target, label);
        Err("当前操作系统暂不支持启动 ChatGPT 桌面软件".to_string())
    }
}

pub fn get_desktop_zh_launch() -> bool {
    crate::settings::codex_desktop_zh_launch() && is_desktop_zh_launch_authorized()
}

pub fn set_desktop_zh_launch(enabled: bool) -> Result<bool, String> {
    if enabled && !is_desktop_zh_launch_authorized() {
        return Err(format!(
            "{DESKTOP_ZH_UNLOCK_REQUIRED_PREFIX}免代理一键汉化为账号买断功能，请先完成解锁"
        ));
    }
    crate::settings::set_codex_desktop_zh_launch(enabled).map_err(|e| e.to_string())?;
    Ok(get_desktop_zh_launch())
}

pub async fn open_desktop_app(
    force_restart: bool,
) -> Result<crate::codex_desktop_zh::OiOiDesktopLaunchResult, String> {
    let zh_authorized = is_desktop_zh_launch_authorized();
    if crate::settings::codex_desktop_zh_launch() && !zh_authorized {
        let _ = crate::settings::set_codex_desktop_zh_launch(false);
    }

    let status = tokio::task::spawn_blocking(probe_desktop_app_blocking)
        .await
        .map_err(|e| format!("检测桌面客户端任务失败: {e}"))?;
    if !status.supported {
        return Err("当前操作系统暂不支持启动 ChatGPT 桌面软件".to_string());
    }
    if status
        .launch_target
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .is_none()
    {
        return Err(format!(
            "{DESKTOP_APP_NOT_INSTALLED_PREFIX}未检测到已安装的 ChatGPT 客户端，请先前往「环境体检」安装"
        ));
    }

    if zh_authorized && crate::settings::codex_desktop_zh_launch() {
        return crate::codex_desktop_zh::launch_desktop_app_zh(status, force_restart).await;
    }

    let status_scan = status.clone();
    let (running_pids, catalog_stale, config_stale) = tokio::task::spawn_blocking(move || {
        let pids = crate::codex_desktop_zh::list_running_desktop_pids(&status_scan);
        let stale = crate::services::provider::codex_client_catalog::stale_clients(
            &crate::live::engine::DeviceStore::for_device(),
            true,
        )
        .is_some_and(|s| s.others);
        let config_stale = crate::codex_desktop_zh::is_codex_desktop_config_revision_stale();
        (pids, stale, config_stale)
    })
    .await
    .map_err(|e| format!("检查客户端进程失败: {e}"))?;

    let app_name = status
        .app_name
        .clone()
        .unwrap_or_else(|| "ChatGPT".to_string());

    if !running_pids.is_empty() && !force_restart && (catalog_stale || config_stale) {
        return Ok(crate::codex_desktop_zh::OiOiDesktopLaunchResult {
            app_name,
            outcome: crate::codex_desktop_zh::OiOiDesktopLaunchOutcome::AlreadyRunningNeedsRestart,
            zh_enabled: false,
            locale_confirmed: false,
            cjk_control_count: 0,
            detail: Some(STALE_MODEL_CONFIG_RESTART_MESSAGE_NORMAL.to_string()),
        });
    }

    let needs_acknowledge = running_pids.is_empty() || force_restart;
    if !running_pids.is_empty() && force_restart {
        crate::codex_desktop_zh::clear_managed_session().await;
        let status_stop = status.clone();
        tokio::task::spawn_blocking(move || {
            crate::codex_desktop_zh::terminate_running_desktop_app_blocking(&status_stop)
        })
        .await
        .map_err(|e| format!("关闭客户端进程失败: {e}"))??;
        tokio::time::sleep(Duration::from_millis(400)).await;
    }

    let launched_name = tokio::task::spawn_blocking(move || {
        let label = launch_desktop_app_normal_blocking(&status)?;
        if needs_acknowledge {
            crate::services::provider::codex_client_catalog::acknowledge(
                &crate::live::engine::DeviceStore::for_device(),
            );
            crate::codex_desktop_zh::acknowledge_codex_desktop_config_revision();
        }
        Ok::<String, String>(label)
    })
    .await
    .map_err(|e| format!("启动客户端任务失败: {e}"))??;

    Ok(crate::codex_desktop_zh::OiOiDesktopLaunchResult {
        app_name: launched_name,
        outcome: crate::codex_desktop_zh::OiOiDesktopLaunchOutcome::LaunchedNormal,
        zh_enabled: false,
        locale_confirmed: false,
        cjk_control_count: 0,
        detail: None,
    })
}

struct DownloadSlotGuard;

impl Drop for DownloadSlotGuard {
    fn drop(&mut self) {
        DESKTOP_INSTALLER_DOWNLOADING.store(false, std::sync::atomic::Ordering::Release);
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DesktopInstallerManifestEntry {
    #[serde(default)]
    version: String,
    #[serde(default)]
    filename: String,
    #[serde(default)]
    url: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    sha256: String,
    #[serde(default)]
    updated_at: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DesktopInstallerManifest {
    #[serde(default)]
    platforms: HashMap<String, DesktopInstallerManifestEntry>,
    #[serde(default)]
    official_download_url: Option<String>,
}

fn desktop_installer_r2_base() -> &'static str {
    option_env!("OIOI_R2_PUBLIC_BASE")
        .map(str::trim)
        .filter(|s| s.starts_with("https://"))
        .unwrap_or(DEFAULT_R2_PUBLIC_BASE)
        .trim_end_matches('/')
}

fn resolve_effective_host_arch<'a>(
    os: &str,
    compile_arch: &'a str,
    rosetta_translated: bool,
) -> &'a str {
    if os == "macos" && compile_arch == "x86_64" && rosetta_translated {
        "aarch64"
    } else {
        compile_arch
    }
}

fn is_running_under_rosetta() -> bool {
    #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
    {
        let mut translated: libc::c_int = 0;
        let mut size = std::mem::size_of::<libc::c_int>();
        // SAFETY: `sysctl.proc_translated` is a NUL-terminated kernel sysctl name,
        // and `translated` / `size` point to valid initialized stack storage.
        let rc = unsafe {
            libc::sysctlbyname(
                c"sysctl.proc_translated".as_ptr(),
                (&mut translated as *mut libc::c_int).cast(),
                &mut size,
                std::ptr::null_mut(),
                0,
            )
        };
        rc == 0 && translated == 1
    }
    #[cfg(not(all(target_os = "macos", target_arch = "x86_64")))]
    {
        false
    }
}

fn effective_host_arch() -> &'static str {
    resolve_effective_host_arch(
        std::env::consts::OS,
        std::env::consts::ARCH,
        is_running_under_rosetta(),
    )
}

fn unsupported_desktop_installer_message(os: &str, arch: &str) -> String {
    if os == "macos" && arch == "x86_64" {
        "OpenAI 官方 ChatGPT 桌面端暂不支持 Intel 芯片 Mac，请使用 Apple Silicon（M 系列）Mac 或通过终端 Codex CLI 使用。".to_string()
    } else {
        "当前系统平台暂未提供 GPT 桌面客户端镜像安装包，请前往 https://chatgpt.com/download 查看官方支持情况。".to_string()
    }
}

fn desktop_installer_platform_key(os: &str, arch: &str) -> Option<&'static str> {
    match (os, arch) {
        ("macos", "aarch64") => Some("macos-arm64"),
        ("windows", "x86_64") => Some("windows-x64"),
        ("windows", "aarch64") => Some("windows-arm64"),
        _ => None,
    }
}

fn is_valid_sha256_hex(value: &str) -> bool {
    let trimmed = value.trim();
    trimmed.len() == 64 && trimmed.bytes().all(|b| b.is_ascii_hexdigit())
}

fn sanitize_installer_filename(name: &str, platform_key: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed.contains("..")
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || !trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    {
        return Err("安装包文件名包含非法字符".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    let ext_ok = if platform_key.starts_with("macos-") {
        lower.ends_with(".dmg")
    } else if platform_key.starts_with("windows-") {
        lower.ends_with(".msix") || lower.ends_with(".msi") || lower.ends_with(".exe")
    } else {
        false
    };
    if !ext_ok {
        return Err("安装包文件扩展名与当前系统不匹配".to_string());
    }
    Ok(trimmed.to_string())
}

fn is_trusted_installer_url(raw_url: &str, r2_base: &str) -> bool {
    let Ok(url) = Url::parse(raw_url.trim()) else {
        return false;
    };
    let Ok(base) = Url::parse(r2_base.trim()) else {
        return false;
    };
    if url.scheme() != "https" || base.scheme() != "https" {
        return false;
    }
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    let Some(host) = url
        .host_str()
        .map(|h| h.trim_end_matches('.').to_ascii_lowercase())
    else {
        return false;
    };
    let Some(r2_host) = base
        .host_str()
        .map(|h| h.trim_end_matches('.').to_ascii_lowercase())
    else {
        return false;
    };
    host == r2_host
        || host == "oioibot.com"
        || host.ends_with(".oioibot.com")
        || host == "oioiart.com"
        || host.ends_with(".oioiart.com")
}

fn select_desktop_installer_info(
    manifest_json: &str,
    os: &str,
    arch: &str,
    r2_base: &str,
) -> Result<OiOiDesktopInstallerInfo, String> {
    let manifest: DesktopInstallerManifest =
        serde_json::from_str(manifest_json).map_err(|e| format!("解析镜像清单失败: {e}"))?;
    let fallback_url = manifest
        .official_download_url
        .as_deref()
        .map(str::trim)
        .filter(|s| s.starts_with("https://"))
        .unwrap_or(CHATGPT_OFFICIAL_DOWNLOAD_URL)
        .to_string();

    let Some(platform_key) = desktop_installer_platform_key(os, arch) else {
        return Ok(OiOiDesktopInstallerInfo {
            available: false,
            platform_key: None,
            version: None,
            filename: None,
            download_url: None,
            size: None,
            sha256: None,
            updated_at: None,
            fallback_url,
            source: "official".to_string(),
        });
    };

    let Some(entry) = manifest.platforms.get(platform_key) else {
        return Ok(OiOiDesktopInstallerInfo {
            available: false,
            platform_key: Some(platform_key.to_string()),
            version: None,
            filename: None,
            download_url: None,
            size: None,
            sha256: None,
            updated_at: None,
            fallback_url,
            source: "official".to_string(),
        });
    };

    let version = entry.version.trim().to_string();
    if version.is_empty() {
        return Err("镜像清单缺少版本号".to_string());
    }
    let filename = sanitize_installer_filename(&entry.filename, platform_key)?;
    if !is_trusted_installer_url(&entry.url, r2_base) {
        return Err("镜像下载地址不在受信域名白名单内".to_string());
    }
    if !(MIN_DESKTOP_INSTALLER_BYTES..=MAX_DESKTOP_INSTALLER_BYTES).contains(&entry.size) {
        return Err(format!("镜像文件大小异常: {} bytes", entry.size));
    }
    if !is_valid_sha256_hex(&entry.sha256) {
        return Err("镜像 SHA-256 校验值无效".to_string());
    }

    Ok(OiOiDesktopInstallerInfo {
        available: true,
        platform_key: Some(platform_key.to_string()),
        version: Some(version),
        filename: Some(filename),
        download_url: Some(entry.url.trim().to_string()),
        size: Some(entry.size),
        sha256: Some(entry.sha256.trim().to_ascii_lowercase()),
        updated_at: entry
            .updated_at
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        fallback_url,
        source: "r2".to_string(),
    })
}

fn official_fallback_installer_info() -> OiOiDesktopInstallerInfo {
    OiOiDesktopInstallerInfo {
        available: false,
        platform_key: desktop_installer_platform_key(std::env::consts::OS, effective_host_arch())
            .map(str::to_string),
        version: None,
        filename: None,
        download_url: None,
        size: None,
        sha256: None,
        updated_at: None,
        fallback_url: CHATGPT_OFFICIAL_DOWNLOAD_URL.to_string(),
        source: "official".to_string(),
    }
}

async fn fetch_desktop_installer_info_strict() -> Result<OiOiDesktopInstallerInfo, String> {
    let r2_base = desktop_installer_r2_base();
    let arch = effective_host_arch();
    if desktop_installer_platform_key(std::env::consts::OS, arch).is_none() {
        return Ok(official_fallback_installer_info());
    }
    let manifest_url = format!("{r2_base}/releases/chatgpt-desktop/manifest.json");
    let client = build_http_client_with_timeouts(10, 8)?;
    let resp = client
        .get(&manifest_url)
        .send()
        .await
        .map_err(|e| format!("获取 R2 安装包清单失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("R2 安装包清单返回状态码 {}", resp.status()));
    }
    let body = read_response_text_limited(resp, 512 * 1024, "ChatGPT 镜像清单").await?;
    select_desktop_installer_info(&body, std::env::consts::OS, arch, r2_base)
}

pub async fn get_desktop_installer_info() -> OiOiDesktopInstallerInfo {
    fetch_desktop_installer_info_strict()
        .await
        .unwrap_or_else(|_| official_fallback_installer_info())
}

fn build_download_http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| format!("初始化下载客户端失败: {e}"))
}

fn format_sha256_hex(digest: &[u8]) -> String {
    use std::fmt::Write;
    let mut out = String::with_capacity(digest.len() * 2);
    for b in digest {
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn compute_file_sha256_if_size_matches(
    path: &Path,
    expected_size: u64,
) -> Result<Option<String>, String> {
    let Ok(meta) = std::fs::metadata(path) else {
        return Ok(None);
    };
    if !meta.is_file() || meta.len() != expected_size {
        return Ok(None);
    }
    use std::io::Read;
    let file = std::fs::File::open(path).map_err(|e| format!("读取已下载安装包失败: {e}"))?;
    let mut reader = std::io::BufReader::new(file);
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = reader
            .read(&mut buf)
            .map_err(|e| format!("校验已下载安装包失败: {e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(Some(format_sha256_hex(&hasher.finalize())))
}

fn open_downloaded_installer_blocking(path: &Path) -> Result<(), String> {
    if !path.is_file() {
        return Err(format!("未找到已下载的安装包: {}", path.display()));
    }

    #[cfg(target_os = "macos")]
    {
        let status_code = std::process::Command::new("/usr/bin/open")
            .arg(path)
            .status()
            .map_err(|e| format!("打开安装包失败: {e}"))?;
        if !status_code.success() {
            return Err(format!("打开安装包失败 (退出码 {:?})", status_code.code()));
        }
        Ok(())
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("explorer.exe")
            .arg(path)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("打开安装包失败: {e}"))?;
        Ok(())
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        Err("当前操作系统暂不支持直接打开该安装包".to_string())
    }
}

fn emit_installer_progress(
    app: &AppHandle,
    stage: &str,
    downloaded_bytes: u64,
    total_bytes: u64,
    version: Option<&str>,
    file_path: Option<&Path>,
    message: Option<&str>,
) {
    let percent = if total_bytes > 0 {
        ((downloaded_bytes as f64 / total_bytes as f64) * 100.0).clamp(0.0, 100.0)
    } else {
        0.0
    };
    let _ = app.emit(
        DESKTOP_INSTALLER_PROGRESS_EVENT,
        OiOiDesktopInstallerProgressEvent {
            stage: stage.to_string(),
            downloaded_bytes,
            total_bytes,
            percent,
            version: version.map(str::to_string),
            file_path: file_path.map(|p| p.display().to_string()),
            message: message.map(str::to_string),
        },
    );
}

async fn download_desktop_installer_inner(
    app: &AppHandle,
) -> Result<OiOiDesktopInstallerDownloadResult, String> {
    emit_installer_progress(app, "fetching_manifest", 0, 0, None, None, None);

    let info = fetch_desktop_installer_info_strict().await?;
    if !info.available {
        return Err(unsupported_desktop_installer_message(
            std::env::consts::OS,
            effective_host_arch(),
        ));
    }
    let version = info
        .version
        .clone()
        .ok_or_else(|| "镜像清单缺少版本号".to_string())?;
    let filename = info
        .filename
        .clone()
        .ok_or_else(|| "镜像清单缺少文件名".to_string())?;
    let download_url = info
        .download_url
        .clone()
        .ok_or_else(|| "镜像清单缺少下载地址".to_string())?;
    let expected_size = info
        .size
        .ok_or_else(|| "镜像清单缺少文件大小".to_string())?;
    let expected_sha256 = info
        .sha256
        .clone()
        .ok_or_else(|| "镜像清单缺少 SHA-256".to_string())?;

    let download_dir =
        dirs::download_dir().unwrap_or_else(|| std::env::temp_dir().join("oioi-codex-downloads"));
    let dir_for_create = download_dir.clone();
    tokio::task::spawn_blocking(move || std::fs::create_dir_all(&dir_for_create))
        .await
        .map_err(|e| format!("创建下载目录任务失败: {e}"))?
        .map_err(|e| format!("创建下载目录失败: {e}"))?;

    let dest_path = download_dir.join(&filename);
    let dest_for_reuse = dest_path.clone();
    let reused_hash = tokio::task::spawn_blocking(move || {
        compute_file_sha256_if_size_matches(&dest_for_reuse, expected_size)
    })
    .await
    .map_err(|e| format!("校验缓存安装包任务失败: {e}"))??;

    if let Some(local_sha256) = reused_hash {
        if local_sha256.eq_ignore_ascii_case(&expected_sha256) {
            emit_installer_progress(
                app,
                "opening",
                expected_size,
                expected_size,
                Some(&version),
                Some(&dest_path),
                None,
            );
            let open_target = dest_path.clone();
            tokio::task::spawn_blocking(move || open_downloaded_installer_blocking(&open_target))
                .await
                .map_err(|e| format!("打开安装包任务失败: {e}"))??;
            emit_installer_progress(
                app,
                "ready",
                expected_size,
                expected_size,
                Some(&version),
                Some(&dest_path),
                None,
            );
            return Ok(OiOiDesktopInstallerDownloadResult {
                file_path: dest_path.display().to_string(),
                version,
                filename,
                sha256: local_sha256,
                size: expected_size,
                reused_existing: true,
                opened: true,
            });
        }
    }

    let part_path = download_dir.join(format!("{filename}.{}.part", Uuid::new_v4().simple()));
    let client = build_download_http_client()?;
    let resp = client
        .get(&download_url)
        .send()
        .await
        .map_err(|e| format!("连接下载镜像失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("下载镜像返回状态码 {}", resp.status()));
    }
    if let Some(len) = resp.content_length() {
        if len != expected_size {
            return Err(format!(
                "镜像响应体大小 ({len} bytes) 与清单声明 ({expected_size} bytes) 不一致"
            ));
        }
    }

    emit_installer_progress(
        app,
        "downloading",
        0,
        expected_size,
        Some(&version),
        Some(&dest_path),
        None,
    );

    let (tx, mut rx) = tokio::sync::mpsc::channel::<bytes::Bytes>(16);
    let part_for_writer = part_path.clone();
    let writer_handle = tokio::task::spawn_blocking(move || -> Result<(u64, String), String> {
        use std::io::Write;
        let file = std::fs::File::create(&part_for_writer)
            .map_err(|e| format!("创建临时安装包失败: {e}"))?;
        let mut writer = std::io::BufWriter::with_capacity(256 * 1024, file);
        let mut hasher = Sha256::new();
        let mut written: u64 = 0;
        while let Some(chunk) = rx.blocking_recv() {
            written = written
                .checked_add(chunk.len() as u64)
                .ok_or_else(|| "下载体积计数溢出".to_string())?;
            if written > expected_size || written > MAX_DESKTOP_INSTALLER_BYTES {
                return Err("下载体积超出清单限制，已中止下载".to_string());
            }
            hasher.update(&chunk);
            writer
                .write_all(&chunk)
                .map_err(|e| format!("写入安装包失败: {e}"))?;
        }
        writer
            .flush()
            .map_err(|e| format!("刷新安装包磁盘缓存失败: {e}"))?;
        writer
            .get_ref()
            .sync_all()
            .map_err(|e| format!("同步安装包至磁盘失败: {e}"))?;
        Ok((written, format_sha256_hex(&hasher.finalize())))
    });

    use futures::StreamExt;
    let mut stream = resp.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut last_emit = std::time::Instant::now();

    let stream_res: Result<(), String> = async {
        while let Some(item) = stream.next().await {
            let chunk = item.map_err(|e| format!("接收安装包数据流失败: {e}"))?;
            if chunk.is_empty() {
                continue;
            }
            downloaded = downloaded
                .checked_add(chunk.len() as u64)
                .ok_or_else(|| "下载字节计数溢出".to_string())?;
            if downloaded > expected_size || downloaded > MAX_DESKTOP_INSTALLER_BYTES {
                return Err("下载文件体积超出清单声明，已中止下载".to_string());
            }
            tx.send(chunk)
                .await
                .map_err(|_| "写入临时安装包线程已提前终止".to_string())?;
            if last_emit.elapsed() >= Duration::from_millis(150) {
                emit_installer_progress(
                    app,
                    "downloading",
                    downloaded,
                    expected_size,
                    Some(&version),
                    Some(&dest_path),
                    None,
                );
                last_emit = std::time::Instant::now();
            }
        }
        Ok(())
    }
    .await;

    drop(tx);
    let writer_join = writer_handle
        .await
        .map_err(|e| format!("写盘线程异常结束: {e}"));

    if let Err(err) = stream_res {
        let _ = std::fs::remove_file(&part_path);
        return Err(err);
    }

    let (actual_written, computed_sha256) = match writer_join {
        Ok(Ok(res)) => res,
        Ok(Err(err)) => {
            let _ = std::fs::remove_file(&part_path);
            return Err(err);
        }
        Err(err) => {
            let _ = std::fs::remove_file(&part_path);
            return Err(err);
        }
    };

    emit_installer_progress(
        app,
        "verifying",
        actual_written,
        expected_size,
        Some(&version),
        Some(&dest_path),
        None,
    );

    if actual_written != expected_size {
        let _ = std::fs::remove_file(&part_path);
        return Err(format!(
            "下载文件不完整 ({actual_written} / {expected_size} bytes)"
        ));
    }
    if !computed_sha256.eq_ignore_ascii_case(&expected_sha256) {
        let _ = std::fs::remove_file(&part_path);
        return Err("安装包 SHA-256 校验失败，已清理损坏文件，请重试".to_string());
    }

    let part_for_rename = part_path.clone();
    let dest_for_rename = dest_path.clone();
    let rename_res = tokio::task::spawn_blocking(move || -> Result<(), String> {
        if dest_for_rename.exists() {
            let _ = std::fs::remove_file(&dest_for_rename);
        }
        std::fs::rename(&part_for_rename, &dest_for_rename)
            .map_err(|e| format!("保存安装包至下载目录失败: {e}"))
    })
    .await
    .map_err(|e| format!("保存安装包任务失败: {e}"))?;

    if let Err(err) = rename_res {
        let _ = std::fs::remove_file(&part_path);
        return Err(err);
    }

    emit_installer_progress(
        app,
        "opening",
        expected_size,
        expected_size,
        Some(&version),
        Some(&dest_path),
        None,
    );

    let open_target = dest_path.clone();
    tokio::task::spawn_blocking(move || open_downloaded_installer_blocking(&open_target))
        .await
        .map_err(|e| format!("打开安装包任务失败: {e}"))??;

    emit_installer_progress(
        app,
        "ready",
        expected_size,
        expected_size,
        Some(&version),
        Some(&dest_path),
        None,
    );

    Ok(OiOiDesktopInstallerDownloadResult {
        file_path: dest_path.display().to_string(),
        version,
        filename,
        sha256: computed_sha256,
        size: expected_size,
        reused_existing: false,
        opened: true,
    })
}

pub async fn download_desktop_installer(
    app: AppHandle,
) -> Result<OiOiDesktopInstallerDownloadResult, String> {
    if DESKTOP_INSTALLER_DOWNLOADING
        .compare_exchange(
            false,
            true,
            std::sync::atomic::Ordering::AcqRel,
            std::sync::atomic::Ordering::Acquire,
        )
        .is_err()
    {
        return Err("已有下载任务正在进行中，请等待完成".to_string());
    }
    let _guard = DownloadSlotGuard;
    match download_desktop_installer_inner(&app).await {
        Ok(res) => Ok(res),
        Err(err) => {
            emit_installer_progress(&app, "error", 0, 0, None, None, Some(&err));
            Err(err)
        }
    }
}

pub async fn check_environment(state: &AppState) -> Result<OiOiEnvironmentCheckView, String> {
    let app_state = state.clone();
    tokio::task::spawn_blocking(move || {
        std::thread::scope(|scope| {
            let node_handle = scope.spawn(|| crate::commands::probe_runtime_binary("node"));
            let npm_handle = scope.spawn(|| crate::commands::probe_runtime_binary("npm"));
            let codex_handle = scope.spawn(|| crate::commands::local_tool_version("codex"));
            let desktop_handle = scope.spawn(probe_desktop_app_blocking);
            let cfg_handle = scope.spawn(|| check_codex_live_config_blocking(&app_state));

            let node_probe =
                node_handle
                    .join()
                    .unwrap_or_else(|_| crate::commands::RuntimeBinaryProbe {
                        installed: false,
                        version: None,
                        path: None,
                        error: Some("Node.js 探测线程异常".to_string()),
                    });
            let npm_probe =
                npm_handle
                    .join()
                    .unwrap_or_else(|_| crate::commands::RuntimeBinaryProbe {
                        installed: false,
                        version: None,
                        path: None,
                        error: Some("npm 探测线程异常".to_string()),
                    });
            let codex_cli_version = codex_handle.join().ok().flatten();
            let desktop_app = desktop_handle.join().unwrap_or_default();
            let codex_config = cfg_handle
                .join()
                .unwrap_or_else(|_| check_codex_live_config_blocking(&app_state));

            let major = node_probe.version.as_deref().and_then(parse_node_major);
            let meets_minimum = major.is_some_and(|m| m >= 18);

            OiOiEnvironmentCheckView {
                platform: std::env::consts::OS.to_string(),
                arch: effective_host_arch().to_string(),
                node: OiOiNodeStatus {
                    installed: node_probe.installed,
                    version: node_probe.version,
                    major,
                    meets_minimum,
                    path: node_probe.path,
                    error: node_probe.error,
                },
                npm: npm_probe,
                codex_cli_version,
                codex_config,
                desktop_app,
            }
        })
    })
    .await
    .map_err(|e| format!("执行环境体检失败: {e}"))
}

fn read_codex_gateway_target_blocking(state: &AppState) -> (Option<String>, Option<String>) {
    let live_base_url = std::fs::read_to_string(crate::codex_config::get_codex_config_path())
        .ok()
        .and_then(|text| crate::codex_config::extract_codex_base_url(&text));
    let live_api_key = std::fs::read_to_string(crate::codex_config::get_codex_auth_path())
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|v| {
            v.get("OPENAI_API_KEY")
                .and_then(Value::as_str)
                .map(|s| s.trim().to_string())
        })
        .filter(|s| !s.is_empty());

    let in_proxy = crate::mode::current::is_proxy(&AppType::Codex);
    let base_is_loopback = live_base_url
        .as_deref()
        .is_some_and(is_loopback_gateway_url);
    let key_is_placeholder = live_api_key
        .as_deref()
        .is_some_and(is_proxy_placeholder_key);

    let mut base_url = if in_proxy || base_is_loopback {
        None
    } else {
        live_base_url
    };
    let mut api_key = if in_proxy || key_is_placeholder {
        None
    } else {
        live_api_key
    };

    if base_url.is_none() || api_key.is_none() {
        if let Ok(Some(provider)) = state
            .db
            .get_provider_by_id(OIOI_MANAGED_PROVIDER_ID, &AppType::Codex)
        {
            if base_url.is_none() {
                base_url = provider
                    .settings_config
                    .get("config")
                    .and_then(Value::as_str)
                    .and_then(crate::codex_config::extract_codex_base_url);
            }
            if api_key.is_none() {
                api_key = provider
                    .settings_config
                    .pointer("/auth/OPENAI_API_KEY")
                    .and_then(Value::as_str)
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty() && !is_proxy_placeholder_key(s));
            }
        }
    }

    (base_url, api_key)
}

fn build_status_connectivity_detail(
    status_payload: &OiOiStatusResponse,
) -> (String, Option<bool>, Option<String>) {
    if let Some(sub) = status_payload
        .subscription
        .as_ref()
        .filter(|s| s.has_active)
    {
        let title = if sub.primary_plan_title.trim().is_empty() {
            "有效订阅套餐"
        } else {
            sub.primary_plan_title.trim()
        };
        let sub_summary = if sub.unlimited_quota {
            format!("订阅「{title}」生效中（不限额度）")
        } else {
            format!(
                "订阅「{title}」生效中（当前周期剩余 ${:.2}）",
                sub.remaining_usd
            )
        };
        let detail = format!("已连接 OiOi 生态服务，{sub_summary}");
        return (detail, Some(true), Some(sub_summary));
    }
    if status_payload
        .subscription
        .as_ref()
        .is_some_and(|s| s.unavailable)
    {
        return (
            "已连接 OiOi 生态服务，但暂时无法读取订阅状态（请稍后刷新）".to_string(),
            None,
            None,
        );
    }
    (
        "已连接 OiOi 生态服务，托管账号状态正常（当前暂无有效订阅）".to_string(),
        Some(false),
        None,
    )
}

pub async fn test_connectivity(state: &AppState) -> Result<OiOiConnectivityCheckView, String> {
    let client = build_http_client_with_timeouts(15, 8)?;

    // 1. OiOi 生态后端探测（已登录测 /api/codex/status，未登录测 /api/health）
    let session_opt = {
        let _guard = OIOI_SESSION_LOCK.lock().await;
        ensure_valid_session_locked(&client).await.ok()
    };

    let mut remaining_usd = None;
    let mut has_active_subscription = None;
    let mut subscription_summary = None;
    let oioi_service = if let Some(sess) = session_opt {
        let target = format!("{}/api/codex/status", sess.origin);
        let started = tokio::time::Instant::now();
        match client
            .get(&target)
            .bearer_auth(&sess.access_token)
            .send()
            .await
        {
            Ok(resp) => {
                let latency_ms = started.elapsed().as_millis() as u64;
                let code = resp.status().as_u16();
                if resp.status().is_success() {
                    if let Ok(status_payload) =
                        parse_oioi_response::<OiOiStatusResponse>(resp).await
                    {
                        remaining_usd = Some(status_payload.balance.remaining_usd);
                        let (detail, has_sub, sub_text) =
                            build_status_connectivity_detail(&status_payload);
                        has_active_subscription = has_sub;
                        subscription_summary = sub_text;
                        OiOiConnectivityProbe {
                            ok: true,
                            status_code: Some(code),
                            latency_ms,
                            target,
                            detail: sanitize_upstream_branding_text(&detail),
                        }
                    } else {
                        OiOiConnectivityProbe {
                            ok: true,
                            status_code: Some(code),
                            latency_ms,
                            target,
                            detail: "OiOi 服务可达".to_string(),
                        }
                    }
                } else if code == 401 {
                    OiOiConnectivityProbe {
                        ok: false,
                        status_code: Some(code),
                        latency_ms,
                        target,
                        detail: "OiOi 登录态已过期，请点击「退出」后重新登录".to_string(),
                    }
                } else {
                    OiOiConnectivityProbe {
                        ok: false,
                        status_code: Some(code),
                        latency_ms,
                        target,
                        detail: format!("OiOi 生态接口返回异常状态 HTTP {code}"),
                    }
                }
            }
            Err(err) => OiOiConnectivityProbe {
                ok: false,
                status_code: None,
                latency_ms: started.elapsed().as_millis() as u64,
                target,
                detail: sanitize_upstream_branding_text(&format!("无法连接 OiOi 服务: {err}")),
            },
        }
    } else {
        let origin = load_session_from_disk()
            .and_then(|s| normalize_oioi_origin(Some(&s.origin)).ok())
            .unwrap_or_else(|| DEFAULT_OIOI_ORIGIN.to_string());
        let target = format!("{origin}/api/health");
        let started = tokio::time::Instant::now();
        match client.get(&target).send().await {
            Ok(resp) => {
                let latency_ms = started.elapsed().as_millis() as u64;
                let code = resp.status().as_u16();
                let ok = resp.status().is_success();
                OiOiConnectivityProbe {
                    ok,
                    status_code: Some(code),
                    latency_ms,
                    target,
                    detail: if ok {
                        "OiOi 身份服务在线（请先点击「登录 OiOi 账号」完成托管授权）".to_string()
                    } else {
                        format!("OiOi 服务返回 HTTP {code}")
                    },
                }
            }
            Err(err) => OiOiConnectivityProbe {
                ok: false,
                status_code: None,
                latency_ms: started.elapsed().as_millis() as u64,
                target,
                detail: sanitize_upstream_branding_text(&format!("无法连接 OiOi 服务: {err}")),
            },
        }
    };

    // 2. 服务器网关 /models 探测（仅拉模型列表，零 Token 计费）
    let app_state = state.clone();
    let (base_url_opt, api_key_opt) =
        tokio::task::spawn_blocking(move || read_codex_gateway_target_blocking(&app_state))
            .await
            .map_err(|e| format!("读取本机 Codex 网关配置失败: {e}"))?;

    let mut model_count = 0usize;
    let newapi_gateway = match (base_url_opt, api_key_opt) {
        (Some(base_url), Some(api_key)) => {
            let clean_base = base_url.trim_end_matches('/').to_string();
            let target = format!("{clean_base}/models");
            let started = tokio::time::Instant::now();
            match client.get(&target).bearer_auth(&api_key).send().await {
                Ok(resp) => {
                    let latency_ms = started.elapsed().as_millis() as u64;
                    let code = resp.status().as_u16();
                    let body_text = if (200..300).contains(&code) {
                        read_response_text_limited(resp, MAX_OIOI_RESPONSE_BYTES, " 服务器网关")
                            .await
                            .unwrap_or_default()
                    } else {
                        String::new()
                    };
                    if (200..300).contains(&code) {
                        if let Ok(json_val) = serde_json::from_str::<Value>(&body_text) {
                            if let Some(arr) = json_val.get("data").and_then(Value::as_array) {
                                model_count = arr.len();
                            }
                        }
                        OiOiConnectivityProbe {
                            ok: true,
                            status_code: Some(code),
                            latency_ms,
                            target,
                            detail: format!(
                                "服务器模型网关连通且密钥有效（可读 {model_count} 个模型）"
                            ),
                        }
                    } else if code == 401 {
                        OiOiConnectivityProbe {
                            ok: false,
                            status_code: Some(code),
                            latency_ms,
                            target,
                            detail: "托管 API Key 无效或已被停用，请在面板点击「重置密钥」后重测"
                                .to_string(),
                        }
                    } else if code == 402 || code == 403 {
                        OiOiConnectivityProbe {
                            ok: false,
                            status_code: Some(code),
                            latency_ms,
                            target,
                            detail: "托管账户余额不足或当前分组无权限访问模型列表".to_string(),
                        }
                    } else {
                        OiOiConnectivityProbe {
                            ok: false,
                            status_code: Some(code),
                            latency_ms,
                            target,
                            detail: format!("服务器返回 HTTP {code}"),
                        }
                    }
                }
                Err(err) => OiOiConnectivityProbe {
                    ok: false,
                    status_code: None,
                    latency_ms: started.elapsed().as_millis() as u64,
                    target,
                    detail: sanitize_upstream_branding_text(&format!(
                        "无法连接到服务器（请检查网络或代理设置）: {err}"
                    )),
                },
            }
        }
        _ => OiOiConnectivityProbe {
            ok: false,
            status_code: None,
            latency_ms: 0,
            target: String::new(),
            detail: "本机尚未写入 ~/.codex 托管配置，请先登录 OiOi 账号或点击「重新同步」"
                .to_string(),
        },
    };

    Ok(OiOiConnectivityCheckView {
        oioi_service,
        newapi_gateway,
        model_count,
        remaining_usd,
        has_active_subscription,
        subscription_summary,
    })
}

fn parse_valid_site_origin(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parsed = Url::parse(trimmed).ok()?;
    let host = parsed.host_str()?;
    match parsed.scheme() {
        "https" => {}
        "http" if matches!(host, "127.0.0.1" | "localhost" | "[::1]" | "::1") => {}
        _ => return None,
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return None;
    }
    let port_part = parsed.port().map(|p| format!(":{p}")).unwrap_or_default();
    Some(format!("{}://{}{}", parsed.scheme(), host, port_part))
}

fn extract_newapi_site_origin(candidate: Option<&str>) -> String {
    candidate
        .and_then(parse_valid_site_origin)
        .unwrap_or_else(|| DEFAULT_NEWAPI_SITE_ORIGIN.to_string())
}

fn extract_provider_model(existing: &Provider) -> Option<String> {
    let config_toml = existing
        .settings_config
        .get("config")
        .and_then(Value::as_str)?;
    let doc = config_toml.trim().parse::<DocumentMut>().ok()?;
    doc.get("model")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

fn read_pricing_context_blocking(state: &AppState) -> (String, Option<String>, bool) {
    match state
        .db
        .get_provider_by_id(OIOI_MANAGED_PROVIDER_ID, &AppType::Codex)
    {
        Ok(Some(provider)) => {
            let (base_url, site_url) = extract_provider_endpoints(&provider);
            let origin = parse_valid_site_origin(&site_url)
                .unwrap_or_else(|| extract_newapi_site_origin(Some(&base_url)));
            let current_model = extract_provider_model(&provider);
            (origin, current_model, true)
        }
        _ => (DEFAULT_NEWAPI_SITE_ORIGIN.to_string(), None, false),
    }
}

fn map_raw_pricing_to_view(
    site_origin: String,
    current_model: Option<String>,
    managed_provider_ready: bool,
    raw: RawNewApiPricingResponse,
    status_data: Option<RawNewApiStatusData>,
) -> OiOiModelPricingView {
    let quota_per_unit = status_data
        .as_ref()
        .and_then(|s| s.quota_per_unit)
        .filter(|&v| v > 0.0)
        .unwrap_or(500_000.0);
    let usd_exchange_rate = status_data
        .as_ref()
        .and_then(|s| s.usd_exchange_rate)
        .filter(|&v| v > 0.0)
        .unwrap_or(1.0);
    let quota_display_type = status_data
        .and_then(|s| s.quota_display_type)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "USD".to_string());

    let model_order = raw.model_order.unwrap_or_default();
    let pricing_url = format!("{site_origin}/pricing");

    OiOiModelPricingView {
        site_url: site_origin,
        pricing_url,
        fetched_at: now_unix_secs(),
        quota_per_unit,
        usd_exchange_rate,
        quota_display_type,
        current_model,
        managed_provider_ready,
        auto_groups: raw.auto_groups,
        group_ratio: raw.group_ratio,
        usable_group: raw.usable_group,
        vendors: raw
            .vendors
            .into_iter()
            .map(|v| OiOiPricingVendor {
                id: v.id,
                name: v.name,
                icon: v.icon,
            })
            .collect(),
        supported_endpoint: raw
            .supported_endpoint
            .into_iter()
            .map(|(k, v)| {
                (
                    k,
                    OiOiPricingEndpoint {
                        path: v.path,
                        method: v.method,
                    },
                )
            })
            .collect(),
        recommended_order: model_order.recommended,
        request_order: model_order.requests,
        token_order: model_order.tokens,
        models: raw
            .data
            .into_iter()
            .map(|m| OiOiPricingModelItem {
                model_name: m.model_name,
                description: m.description,
                icon: m.icon,
                vendor_id: m.vendor_id,
                quota_type: m.quota_type,
                model_ratio: m.model_ratio,
                model_price: m.model_price,
                completion_ratio: m.completion_ratio,
                owner_by: m.owner_by,
                enable_groups: m.enable_groups,
                supported_endpoint_types: m.supported_endpoint_types,
                billing_mode: m.billing_mode,
                billing_expr: m.billing_expr,
                tags: m.tags,
            })
            .collect(),
    }
}

pub async fn list_model_pricing(state: &AppState) -> Result<OiOiModelPricingView, String> {
    let app_state = state.clone();
    let (site_origin, current_model, managed_provider_ready) =
        tokio::task::spawn_blocking(move || read_pricing_context_blocking(&app_state))
            .await
            .map_err(|e| format!("读取本地服务器节点配置失败: {e}"))?;

    let client = build_http_client_with_timeouts(15, 8)?;

    let pricing_api_url = format!("{site_origin}/api/pricing");
    let status_api_url = format!("{site_origin}/api/status");

    let (pricing_res, status_res) = tokio::join!(
        client.get(&pricing_api_url).send(),
        client.get(&status_api_url).send(),
    );

    let pricing_resp = pricing_res
        .map_err(|e| sanitize_upstream_branding_text(&format!("获取模型价格失败: {e}")))?;
    let pricing_status = pricing_resp.status();
    if !pricing_status.is_success() {
        return Err(format!("模型价格接口返回 HTTP {}", pricing_status.as_u16()));
    }
    let pricing_body =
        read_response_text_limited(pricing_resp, MAX_OIOI_RESPONSE_BYTES, "模型价格").await?;

    let raw_pricing: RawNewApiPricingResponse =
        serde_json::from_str(&pricing_body).map_err(|e| format!("解析模型价格数据失败: {e}"))?;
    if !raw_pricing.success {
        let msg = raw_pricing.message.trim();
        return Err(if msg.is_empty() {
            "服务器模型价格接口返回失败状态".to_string()
        } else {
            sanitize_upstream_branding_text(msg)
        });
    }

    let status_data = match status_res {
        Ok(resp) if resp.status().is_success() => {
            read_response_text_limited(resp, MAX_OIOI_RESPONSE_BYTES, "站点状态")
                .await
                .ok()
                .and_then(|text| serde_json::from_str::<RawNewApiStatusResponse>(&text).ok())
                .filter(|s| s.success)
                .and_then(|s| s.data)
        }
        _ => None,
    };

    Ok(map_raw_pricing_to_view(
        site_origin,
        current_model,
        managed_provider_ready,
        raw_pricing,
        status_data,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_pair_generates_rfc7636_s256_challenge() {
        let (verifier, challenge) = generate_pkce_pair();
        assert_eq!(verifier.len(), 43);
        assert_eq!(challenge.len(), 43);
        let recomputed = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        assert_eq!(challenge, recomputed);
    }

    #[test]
    fn loopback_callback_parser_handles_code_and_errors() {
        let ok_req = "GET /callback?code=abc123&state=xyz HTTP/1.1";
        let parsed = parse_loopback_callback_query(ok_req).expect("should parse callback");
        assert_eq!(parsed.path, "/callback");
        assert_eq!(parsed.code.as_deref(), Some("abc123"));
        assert_eq!(parsed.state.as_deref(), Some("xyz"));

        let favicon = "GET /favicon.ico HTTP/1.1";
        assert_eq!(
            parse_loopback_callback_query(favicon).unwrap().path,
            "/favicon.ico"
        );
    }

    #[test]
    fn normalize_origin_accepts_https_and_loopback_rejects_plain_remote() {
        assert_eq!(
            normalize_oioi_origin(Some("https://oioiart.com/")).unwrap(),
            "https://oioiart.com"
        );
        assert_eq!(
            normalize_oioi_origin(Some("http://127.0.0.1:8080/")).unwrap(),
            "http://127.0.0.1:8080"
        );
        assert!(normalize_oioi_origin(Some("http://example.com")).is_err());
        assert!(normalize_oioi_origin(Some("https://oioiart.com/?a=1")).is_err());
    }

    #[test]
    fn build_provider_preserves_selected_model_and_writes_valid_toml() {
        let (mut first, model1) = build_oioi_codex_provider(
            None,
            "https://api.oioibot.com/v1",
            "https://api.oioibot.com",
            "sk-1234567890",
            None,
            "gpt-6-sol",
        )
        .expect("build first provider");
        assert_eq!(model1, "gpt-6-sol");
        assert_eq!(first.name, "OiOi Codex");
        let cfg = first.settings_config["config"]
            .as_str()
            .unwrap()
            .to_string();
        crate::codex_config::validate_config_toml(&cfg).expect("valid codex toml");
        assert!(cfg.contains("name = \"OiOi Codex\""));
        assert!(cfg.contains("requires_openai_auth = true"));

        // 模拟用户在设置页新增了 modelCatalog 与 1M 上下文窗口参数
        first.settings_config["modelCatalog"] = json!({
            "models": [{ "model": "gpt-6.2-sol", "contextWindow": 1000000 }]
        });
        let updated_cfg = format!(
            "model_context_window = 1000000\nmodel_auto_compact_token_limit = 900000\n{cfg}"
        );
        first.settings_config["config"] = json!(updated_cfg);

        let (switched, model2) = build_oioi_codex_provider(
            Some(&first),
            "https://api.oioibot.com/v1",
            "https://api.oioibot.com",
            "sk-newkey9999",
            Some("gpt-6.2-sol"),
            "gpt-6-sol",
        )
        .expect("switch model");
        assert_eq!(model2, "gpt-6.2-sol");
        assert_eq!(
            switched.settings_config["modelCatalog"],
            json!({
                "models": [{ "model": "gpt-6.2-sol", "contextWindow": 1000000 }]
            })
        );
        let switched_cfg = switched.settings_config["config"].as_str().unwrap();
        assert!(switched_cfg.contains("model_context_window = 1000000"));
        assert!(switched_cfg.contains("model_auto_compact_token_limit = 900000"));

        let (rotated, model3) = build_oioi_codex_provider(
            Some(&switched),
            "https://api.oioibot.com/v1",
            "https://api.oioibot.com",
            "sk-rotated5555",
            None,
            "gpt-6-sol",
        )
        .expect("rotate key preserves model");
        assert_eq!(model3, "gpt-6.2-sol");
        assert_eq!(
            rotated.settings_config["modelCatalog"],
            json!({
                "models": [{ "model": "gpt-6.2-sol", "contextWindow": 1000000 }]
            })
        );
        let rotated_cfg = rotated.settings_config["config"].as_str().unwrap();
        assert!(rotated_cfg.contains("model_context_window = 1000000"));
        assert!(rotated_cfg.contains("model_auto_compact_token_limit = 900000"));
        assert_eq!(
            rotated
                .settings_config
                .pointer("/auth/OPENAI_API_KEY")
                .and_then(Value::as_str),
            Some("sk-rotated5555")
        );
    }

    #[test]
    fn mask_api_key_hides_middle_chars() {
        assert_eq!(mask_api_key("sk-abcdefgh1234"), "sk-****1234");
        assert_eq!(mask_api_key("short"), "sk-****");
    }

    #[test]
    fn validates_https_payment_url_and_parses_order_dtos() {
        assert!(validate_https_payment_url("https://pay.example.test/submit.php?pid=1").is_ok());
        assert!(validate_https_payment_url("http://insecure.example/pay").is_err());
        assert!(validate_https_payment_url("javascript:alert(1)").is_err());
        assert_eq!(
            validate_codex_order_no("CX20261130120000ABC").unwrap(),
            "CX20261130120000ABC"
        );
        assert!(validate_codex_order_no("../secret").is_err());
        assert_eq!(
            validate_codex_group_no("CXG20261225120000AB12").unwrap(),
            "CXG20261225120000AB12"
        );
        assert!(validate_codex_group_no("../bad").is_err());
        assert!(validate_codex_group_no("").is_err());
        assert_eq!(normalize_pay_channel(None).unwrap(), "wxpay");
        assert_eq!(normalize_pay_channel(Some(" ALIPAY ")).unwrap(), "alipay");
        assert!(normalize_pay_channel(Some("card")).is_err());
        assert_eq!(normalize_checkout_mode(None).unwrap(), "qrcode");
        assert_eq!(
            normalize_checkout_mode(Some("redirect")).unwrap(),
            "redirect"
        );
        assert!(normalize_checkout_mode(Some("iframe")).is_err());

        let plans_json = r#"{
            "items": [{
                "id": 1,
                "code": "starter-5usd",
                "name": "入门包",
                "description": "按量不限期",
                "planType": "quota_pack",
                "quotaCents": 500,
                "quotaUsd": 5.0,
                "amountFen": 3500,
                "amount": "35.00",
                "badge": "推荐",
                "sortOrder": 10,
                "enabled": true
            }],
            "currency": "CNY",
            "paymentAvailable": true,
            "paymentUnavailableReason": ""
        }"#;
        let plans: OiOiCodexPlansView = serde_json::from_str(plans_json).expect("parse plans");
        assert_eq!(plans.items.len(), 1);
        assert!(plans.payment_available);
        assert_eq!(plans.items[0].amount, "35.00");

        let order_json = r#"{
            "order": {
                "orderNo": "CX20261130120000ABC",
                "planId": 1,
                "planCode": "starter-5usd",
                "planName": "入门包",
                "planType": "quota_pack",
                "quotaCents": 500,
                "quotaUsd": 5.0,
                "quotaUnits": 2500000,
                "amountFen": 3500,
                "amount": "35.00",
                "provider": "dulupay",
                "payStatus": "paid",
                "fulfillStatus": "fulfilled",
                "fulfillError": "",
                "createdAt": "2026-11-30T12:00:00Z"
            },
            "balance": {
                "remainingUsd": 5.0,
                "usedUsd": 0.0,
                "totalUsd": 5.0,
                "quotaUnits": 2500000,
                "usedQuotaUnits": 0,
                "quotaPerUnit": 500000
            }
        }"#;
        let got: OiOiGetOrderResponse = serde_json::from_str(order_json).expect("parse order");
        assert_eq!(got.order.fulfill_status, "fulfilled");
        assert_eq!(got.balance.unwrap().remaining_usd, 5.0);
    }

    #[test]
    fn parse_node_major_and_env_connectivity_dtos() {
        assert_eq!(parse_node_major("v22.14.0"), Some(22));
        assert_eq!(parse_node_major("20.11.1"), Some(20));
        assert_eq!(parse_node_major("18"), Some(18));
        assert_eq!(parse_node_major(""), None);
        assert_eq!(parse_node_major("unknown"), None);

        let view = OiOiEnvironmentCheckView {
            platform: "macos".to_string(),
            arch: "aarch64".to_string(),
            node: OiOiNodeStatus {
                installed: true,
                version: Some("22.14.0".to_string()),
                major: Some(22),
                meets_minimum: true,
                path: Some("/opt/homebrew/bin/node".to_string()),
                error: None,
            },
            npm: crate::commands::RuntimeBinaryProbe {
                installed: true,
                version: Some("10.9.2".to_string()),
                path: Some("/opt/homebrew/bin/npm".to_string()),
                error: None,
            },
            codex_cli_version: Some("0.42.0".to_string()),
            codex_config: OiOiCodexConfigCheck {
                config_toml_exists: true,
                config_toml_valid: true,
                auth_json_exists: true,
                has_api_key: true,
                masked_api_key: "sk-****1234".to_string(),
                base_url: Some("https://api.oioibot.com/v1".to_string()),
                model: Some("gpt-6-sol".to_string()),
                is_oioi_managed_active: true,
                config_path: "/tmp/.codex/config.toml".to_string(),
                auth_path: "/tmp/.codex/auth.json".to_string(),
                error: None,
            },
            desktop_app: OiOiDesktopAppStatus {
                installed: true,
                supported: true,
                app_name: Some("ChatGPT".to_string()),
                version: Some("26.1120.50957".to_string()),
                bundle_id: Some("com.openai.codex".to_string()),
                path: Some("/Applications/ChatGPT.app".to_string()),
                has_bundled_codex: true,
                launch_target: Some("/Applications/ChatGPT.app".to_string()),
                error: None,
            },
        };
        let encoded = serde_json::to_value(&view).expect("serialize env check");
        assert_eq!(encoded["node"]["meetsMinimum"], true);
        assert_eq!(encoded["codexConfig"]["isOioiManagedActive"], true);
        assert_eq!(encoded["codexCliVersion"], "0.42.0");
        assert_eq!(encoded["desktopApp"]["installed"], true);
        assert_eq!(encoded["desktopApp"]["hasBundledCodex"], true);
    }

    #[test]
    fn extract_newapi_site_origin_strips_path_and_validates_scheme() {
        assert_eq!(
            extract_newapi_site_origin(Some("https://api.oioibot.com/v1")),
            "https://api.oioibot.com"
        );
        assert_eq!(
            extract_newapi_site_origin(Some("http://127.0.0.1:3001/v1")),
            "http://127.0.0.1:3001"
        );
        assert_eq!(
            extract_newapi_site_origin(Some("http://[::1]:4000/v1")),
            "http://[::1]:4000"
        );
        assert_eq!(
            extract_newapi_site_origin(Some("http://remote.example.com/v1")),
            DEFAULT_NEWAPI_SITE_ORIGIN
        );
        assert_eq!(
            extract_newapi_site_origin(Some("not-a-url")),
            DEFAULT_NEWAPI_SITE_ORIGIN
        );
        assert_eq!(extract_newapi_site_origin(None), DEFAULT_NEWAPI_SITE_ORIGIN);
    }

    #[test]
    fn parses_newapi_pricing_with_tiered_expr_and_null_fields() {
        let pricing_json = r#"{
            "success": true,
            "message": null,
            "auto_groups": ["default", "claude code"],
            "group_ratio": { "default": 1, "claude code": 2, "lite": 0.5 },
            "usable_group": { "default": "默认分组", "VIP-T1": null },
            "vendors": [{ "id": 1, "name": "Gemini", "icon": "Gemini.Color" }],
            "supported_endpoint": {
                "openai": { "path": "/v1/chat/completions", "method": "POST" }
            },
            "model_order": {
                "recommended": null,
                "requests": ["gpt-6-astra", "gpt-image-2"],
                "tokens": ["gpt-6-astra"]
            },
            "data": [
                {
                    "model_name": "gpt-6-astra",
                    "description": "Flagship model",
                    "icon": "OpenAI",
                    "vendor_id": 2,
                    "quota_type": 0,
                    "model_ratio": 37.5,
                    "model_price": 0,
                    "completion_ratio": 2,
                    "owner_by": null,
                    "enable_groups": ["default"],
                    "supported_endpoint_types": ["openai"],
                    "billing_mode": "tiered_expr",
                    "billing_expr": "len <= 272000 ? tier(\"standard\", p * 10 + c * 50 + cr * 1) : tier(\"long_context\", p * 20 + c * 75 + cr * 2)",
                    "tags": null
                },
                {
                    "model_name": "gpt-image-2",
                    "description": "Image model",
                    "icon": "OpenAI",
                    "vendor_id": 2,
                    "quota_type": 1,
                    "model_ratio": 0,
                    "model_price": 0.15,
                    "completion_ratio": 0,
                    "enable_groups": ["default", "image"],
                    "supported_endpoint_types": ["image-generation"],
                    "billing_mode": "tiered_expr",
                    "billing_expr": "(tier(\"res_base\", fixed(0.15))) * (has(param(\"size\"), \"4K\") ? 2 : 1)"
                },
                {
                    "model_name": "claude-opus-4-6",
                    "description": "Standard ratio model",
                    "icon": "Claude.Color",
                    "vendor_id": 3,
                    "quota_type": 0,
                    "model_ratio": 2.5,
                    "model_price": 0,
                    "completion_ratio": 5,
                    "enable_groups": ["claude code"],
                    "supported_endpoint_types": ["anthropic"]
                }
            ]
        }"#;

        let raw: RawNewApiPricingResponse =
            serde_json::from_str(pricing_json).expect("deserialize pricing");
        assert!(raw.success);
        assert_eq!(raw.data.len(), 3);
        assert_eq!(raw.usable_group.get("VIP-T1").map(String::as_str), Some(""));

        let status_json = r#"{
            "success": true,
            "data": {
                "quota_per_unit": 500000,
                "usd_exchange_rate": 1,
                "quota_display_type": "CNY"
            }
        }"#;
        let status: RawNewApiStatusResponse =
            serde_json::from_str(status_json).expect("deserialize status");

        let view = map_raw_pricing_to_view(
            "https://api.oioibot.com".to_string(),
            Some("gpt-6-astra".to_string()),
            true,
            raw,
            status.data,
        );
        assert_eq!(view.pricing_url, "https://api.oioibot.com/pricing");
        assert_eq!(view.quota_display_type, "CNY");
        assert_eq!(view.current_model.as_deref(), Some("gpt-6-astra"));
        assert!(view.managed_provider_ready);
        assert_eq!(view.request_order, vec!["gpt-6-astra", "gpt-image-2"]);
        assert!(view.recommended_order.is_empty());
        assert_eq!(view.models[0].billing_mode.as_deref(), Some("tiered_expr"));
        assert_eq!(view.models[1].quota_type, 1);
        assert_eq!(view.models[2].model_ratio, 2.5);
    }

    #[test]
    fn normalize_origin_enforces_release_and_dev_allowlists() {
        // Release policy: only official domains over HTTPS without custom ports or paths
        assert_eq!(
            normalize_oioi_origin_with_policy(Some("https://oioiart.com/"), false).unwrap(),
            "https://oioiart.com"
        );
        assert_eq!(
            normalize_oioi_origin_with_policy(Some("https://www.oioiart.com"), false).unwrap(),
            "https://www.oioiart.com"
        );
        assert!(normalize_oioi_origin_with_policy(Some("https://www.oioiai.net"), false).is_err());
        assert!(normalize_oioi_origin_with_policy(Some("http://127.0.0.1:8080"), false).is_err());
        assert!(normalize_oioi_origin_with_policy(Some("https://evil.com"), false).is_err());
        assert!(
            normalize_oioi_origin_with_policy(Some("https://oioiart.com:8443"), false).is_err()
        );
        assert!(
            normalize_oioi_origin_with_policy(Some("https://oioiart.com/oauth"), false).is_err()
        );

        // Dev policy: additionally allows oioiai.net and loopback http, still rejects arbitrary domains
        assert_eq!(
            normalize_oioi_origin_with_policy(Some("https://www.oioiai.net"), true).unwrap(),
            "https://www.oioiai.net"
        );
        assert_eq!(
            normalize_oioi_origin_with_policy(Some("http://127.0.0.1:8080"), true).unwrap(),
            "http://127.0.0.1:8080"
        );
        assert!(normalize_oioi_origin_with_policy(Some("https://evil.com"), true).is_err());
        assert!(
            normalize_oioi_origin_with_policy(Some("https://user:pass@oioiart.com"), true).is_err()
        );
    }

    #[test]
    fn html_page_response_escapes_html_and_sets_security_headers() {
        let resp = html_page_response(
            "400 Bad Request",
            "<script>alert(1)</script>",
            "bad & \"quoted\" 'input' <b>tag</b>",
        );
        assert!(resp.contains("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'\r\n"));
        assert!(resp.contains("X-Content-Type-Options: nosniff\r\n"));
        assert!(resp.contains("Referrer-Policy: no-referrer\r\n"));
        assert!(resp.contains("Cache-Control: no-store\r\n"));
        assert!(!resp.contains("<script>"));
        assert!(resp.contains("&lt;script&gt;alert(1)&lt;/script&gt;"));
        assert!(
            resp.contains("bad &amp; &quot;quoted&quot; &#39;input&#39; &lt;b&gt;tag&lt;/b&gt;")
        );
    }

    #[tokio::test]
    async fn wait_for_loopback_code_ignores_wrong_state_and_accepts_valid_callback() {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind loopback test listener");
        let addr = listener.local_addr().expect("listener addr");

        let server =
            tokio::spawn(
                async move { wait_for_loopback_code(listener, "expected_state_123").await },
            );

        // 1. Send forged callback with wrong state and XSS payload in error_description
        let mut forged = tokio::net::TcpStream::connect(addr)
            .await
            .expect("connect forged");
        forged
            .write_all(
                b"GET /callback?error=access_denied&error_description=%3Cscript%3Ealert(1)%3C/script%3E&state=wrong HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
            )
            .await
            .expect("write forged");
        let mut forged_resp = Vec::new();
        forged
            .read_to_end(&mut forged_resp)
            .await
            .expect("read forged resp");
        let forged_text = String::from_utf8_lossy(&forged_resp);
        assert!(forged_text.starts_with("HTTP/1.1 400 Bad Request\r\n"));
        assert!(forged_text.contains("Content-Security-Policy: default-src 'none'"));
        assert!(!forged_text.contains("<script>"));

        // 2. Send legitimate callback with matching state
        let mut legit = tokio::net::TcpStream::connect(addr)
            .await
            .expect("connect legit");
        legit
            .write_all(
                b"GET /callback?code=real_code_456&state=expected_state_123 HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
            )
            .await
            .expect("write legit");
        let mut legit_resp = Vec::new();
        legit
            .read_to_end(&mut legit_resp)
            .await
            .expect("read legit resp");
        let legit_text = String::from_utf8_lossy(&legit_resp);
        assert!(legit_text.starts_with("HTTP/1.1 200 OK\r\n"));

        let code = server
            .await
            .expect("join server")
            .expect("should recover code after forged callback");
        assert_eq!(code, "real_code_456");
    }

    #[tokio::test]
    async fn wait_for_loopback_code_with_cancel_exits_promptly_when_cancelled() {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind loopback test listener");
        let (tx, rx) = tokio::sync::oneshot::channel();
        let server = tokio::spawn(async move {
            wait_for_loopback_code_with_cancel(listener, "expected_state_123", Some(rx)).await
        });

        tx.send(()).expect("send cancel");
        let result = server.await.expect("join server");
        assert_eq!(result.unwrap_err(), OIOI_LOGIN_CANCELLED_CODE);
    }

    #[test]
    fn validates_payment_url_model_name_and_managed_endpoints() {
        assert!(validate_https_payment_url("https://user:pass@pay.example.test/pay").is_err());
        assert!(validate_https_payment_url("https://127.0.0.1/pay").is_err());
        assert!(validate_https_payment_url("https://localhost/pay").is_err());
        assert!(validate_https_payment_url("https://sub.localhost/pay").is_err());
        assert!(validate_https_payment_url("https://10.0.0.1/pay").is_err());
        assert!(validate_https_payment_url("https://169.254.169.254/latest").is_err());
        let long_url = format!("https://pay.example.test/{}", "a".repeat(4100));
        assert!(validate_https_payment_url(&long_url).is_err());

        assert_eq!(
            validate_codex_model_name("  gpt-6-sol  ").unwrap(),
            "gpt-6-sol"
        );
        assert_eq!(
            validate_codex_model_name("claude-opus-4-6").unwrap(),
            "claude-opus-4-6"
        );
        assert!(validate_codex_model_name("").is_err());
        assert!(validate_codex_model_name("gpt 6 sol").is_err());
        assert!(validate_codex_model_name("gpt-6\nmodel = \"evil\"").is_err());
        assert!(validate_codex_model_name(&"x".repeat(257)).is_err());

        assert_eq!(
            validate_managed_endpoint_url("https://api.oioibot.com/v1/", false).unwrap(),
            "https://api.oioibot.com/v1"
        );
        assert!(validate_managed_endpoint_url("http://remote.example/v1", false).is_err());
        assert!(validate_managed_endpoint_url("https://u:p@api.oioibot.com/v1", true).is_err());
        assert!(validate_managed_endpoint_url("https://api.oioibot.com/v1?x=1", true).is_err());
        assert_eq!(
            validate_managed_endpoint_url("http://127.0.0.1:3001/v1", true).unwrap(),
            "http://127.0.0.1:3001/v1"
        );
        assert!(validate_managed_endpoint_url("http://127.0.0.1:3001/v1", false).is_err());
    }

    #[test]
    fn parses_subscription_status_plans_and_order_dtos_with_legacy_compat() {
        let legacy_status_json = r#"{
            "account": {
                "currentGroup": "default",
                "activeTokenId": 11,
                "newapiUsername": "cdx_u7",
                "status": "active"
            },
            "balance": {
                "remainingUsd": 0.0,
                "usedUsd": 0.0,
                "totalUsd": 0.0,
                "quotaUnits": 0,
                "usedQuotaUnits": 0,
                "quotaPerUnit": 500000
            },
            "groups": []
        }"#;
        let legacy_status: OiOiStatusResponse =
            serde_json::from_str(legacy_status_json).expect("legacy status without subscription");
        assert!(legacy_status.subscription.is_none());
        let (_, has_sub, _) = build_status_connectivity_detail(&legacy_status);
        assert_eq!(has_sub, Some(false));

        let sub_status_json = r#"{
            "account": {
                "currentGroup": "vip",
                "activeTokenId": 12,
                "newapiUsername": "cdx_u7",
                "status": "active"
            },
            "balance": {
                "remainingUsd": 0.0,
                "usedUsd": 0.0,
                "totalUsd": 0.0,
                "quotaUnits": 0,
                "usedQuotaUnits": 0,
                "quotaPerUnit": 500000
            },
            "subscription": {
                "hasActive": true,
                "activeCount": 1,
                "billingPreference": "subscription_first",
                "unlimitedQuota": false,
                "totalUsd": 20.0,
                "usedUsd": 2.5,
                "remainingUsd": 17.5,
                "totalQuotaUnits": 10000000,
                "usedQuotaUnits": 1250000,
                "remainQuotaUnits": 8750000,
                "quotaPerUnit": 500000,
                "primaryPlanTitle": "Pro 月卡",
                "primaryEndTime": 1798768198,
                "nextResetTime": 1796600000,
                "activeSubscriptions": [{
                    "id": 501,
                    "planId": 1,
                    "planTitle": "Pro 月卡",
                    "status": "active",
                    "unlimitedQuota": false,
                    "amountTotalUnits": 10000000,
                    "amountUsedUnits": 1250000,
                    "amountRemainUnits": 8750000,
                    "totalUsd": 20.0,
                    "usedUsd": 2.5,
                    "remainingUsd": 17.5,
                    "startTime": 1796000000,
                    "endTime": 1798768198,
                    "nextResetTime": 1796600000,
                    "durationUnit": "month",
                    "durationValue": 1,
                    "quotaResetPeriod": "weekly",
                    "upgradeGroup": "vip",
                    "allowWalletOverflow": true
                }]
            },
            "groups": []
        }"#;
        let sub_status: OiOiStatusResponse =
            serde_json::from_str(sub_status_json).expect("subscription status");
        assert!(sub_status.subscription.as_ref().unwrap().has_active);
        let (detail, has_sub2, summary_txt) = build_status_connectivity_detail(&sub_status);
        assert_eq!(has_sub2, Some(true));
        assert!(detail.contains("Pro 月卡") && summary_txt.unwrap().contains("$17.50"));

        let plans_json = r#"{
            "items": [{
                "id": 3,
                "code": "pro-monthly",
                "name": "Pro 订阅月卡",
                "description": "VIP 专线",
                "planType": "subscription",
                "quotaCents": 2000,
                "quotaUsd": 20.0,
                "amountFen": 9900,
                "amount": "99.00",
                "badge": "推荐",
                "sortOrder": 10,
                "enabled": true,
                "newapiPlanId": 1,
                "unlimitedQuota": false,
                "totalQuotaUnits": 10000000,
                "displayTotalQuotaCents": 360000,
                "displayTotalQuotaUsd": 3600.0,
                "weeklyQuotaReset": true,
                "weeklyQuotaCents": 30000,
                "weeklyQuotaUsd": 300.0,
                "durationUnit": "month",
                "durationValue": 1,
                "quotaResetPeriod": "weekly",
                "upgradeGroup": "vip",
                "allowWalletOverflow": true,
                "maxPurchasePerUser": 0
            }],
            "currency": "CNY",
            "paymentAvailable": true,
            "paymentUnavailableReason": ""
        }"#;
        let plans: OiOiCodexPlansView =
            serde_json::from_str(plans_json).expect("subscription plans view");
        assert_eq!(plans.items[0].plan_type, "subscription");
        assert_eq!(plans.items[0].newapi_plan_id, 1);
        assert_eq!(plans.items[0].quota_reset_period, "weekly");
        assert_eq!(plans.items[0].display_total_quota_cents, 360000);
        assert!((plans.items[0].display_total_quota_usd - 3600.0).abs() < f64::EPSILON);
        assert!(plans.items[0].weekly_quota_reset);
        assert_eq!(plans.items[0].weekly_quota_cents, 30000);
        assert!((plans.items[0].weekly_quota_usd - 300.0).abs() < f64::EPSILON);

        let fallback_plan_json = r#"{
            "id": 4,
            "code": "basic",
            "name": "基础包",
            "amountFen": 1000,
            "amount": "10.00"
        }"#;
        let fallback_plan: OiOiCodexPlan =
            serde_json::from_str(fallback_plan_json).expect("fallback plan defaults");
        assert_eq!(fallback_plan.display_total_quota_cents, 0);
        assert!(!fallback_plan.weekly_quota_reset);
        assert_eq!(fallback_plan.weekly_quota_cents, 0);
        assert_eq!(fallback_plan.category_id, 0);
        assert!(fallback_plan.category_code.is_empty());
        assert!(fallback_plan.category_name.is_empty());
        assert!(plans.categories.is_empty());

        let categorized_plans_json = r#"{
            "categories": [
                {
                    "id": 1,
                    "code": "monthly",
                    "name": "月付",
                    "badge": "",
                    "sortOrder": 10
                },
                {
                    "id": 2,
                    "code": "yearly",
                    "name": "年费",
                    "badge": "省2个月",
                    "sortOrder": 30
                }
            ],
            "items": [{
                "id": 10,
                "code": "blackgold-monthly",
                "name": "黑金月卡",
                "planType": "subscription",
                "categoryId": 1,
                "categoryCode": "monthly",
                "categoryName": "月付",
                "amountFen": 36800,
                "amount": "368.00"
            }],
            "currency": "CNY",
            "paymentAvailable": true,
            "paymentUnavailableReason": ""
        }"#;
        let categorized: OiOiCodexPlansView =
            serde_json::from_str(categorized_plans_json).expect("categorized plans view");
        assert_eq!(categorized.categories.len(), 2);
        assert_eq!(categorized.categories[0].code, "monthly");
        assert_eq!(categorized.categories[1].name, "年费");
        assert_eq!(categorized.categories[1].badge, "省2个月");
        assert_eq!(categorized.categories[1].sort_order, 30);
        assert_eq!(categorized.items[0].category_id, 1);
        assert_eq!(categorized.items[0].category_code, "monthly");
        assert_eq!(categorized.items[0].category_name, "月付");

        let unavailable_status_json = r#"{
            "account": {
                "currentGroup": "default",
                "activeTokenId": 11,
                "newapiUsername": "cdx_u7",
                "status": "active"
            },
            "balance": {
                "remainingUsd": 0.0,
                "usedUsd": 0.0,
                "totalUsd": 0.0,
                "quotaUnits": 0,
                "usedQuotaUnits": 0,
                "quotaPerUnit": 500000
            },
            "subscription": {
                "hasActive": false,
                "activeCount": 0,
                "unavailable": true,
                "error": "upstream timeout",
                "billingPreference": "",
                "unlimitedQuota": false,
                "totalUsd": 0.0,
                "usedUsd": 0.0,
                "remainingUsd": 0.0,
                "totalQuotaUnits": 0,
                "usedQuotaUnits": 0,
                "remainQuotaUnits": 0,
                "quotaPerUnit": 500000,
                "activeSubscriptions": []
            },
            "groups": []
        }"#;
        let unavailable_status: OiOiStatusResponse =
            serde_json::from_str(unavailable_status_json).expect("unavailable subscription status");
        assert!(
            unavailable_status
                .subscription
                .as_ref()
                .unwrap()
                .unavailable
        );
        let (unavail_detail, unavail_has_sub, _) =
            build_status_connectivity_detail(&unavailable_status);
        assert_eq!(unavail_has_sub, None);
        assert!(unavail_detail.contains("无法读取订阅状态"));
    }

    #[test]
    fn portal_ticket_validation_and_envelope_error_parsing() {
        assert_eq!(
            validate_portal_ticket_input(" agent ", "  需要确认订阅重置时间  ").unwrap(),
            ("agent".to_string(), "需要确认订阅重置时间".to_string())
        );
        assert_eq!(
            validate_portal_ticket_input("", "需要咨询开票流程").unwrap(),
            ("other".to_string(), "需要咨询开票流程".to_string())
        );
        assert!(validate_portal_ticket_input("rebate", "非法分类必须被拒绝").is_err());
        assert!(validate_portal_ticket_input("billing", "短").is_err());
        assert!(validate_portal_ticket_input("agent", &"x".repeat(2001)).is_err());

        // 403 envelope with data.code must extract code without serde failure on target type T.
        let unverified_body = r#"{
            "success": false,
            "message": "提交问题反馈前请先认证当前账号邮箱",
            "data": {"code": "email_verification_required"}
        }"#;
        let parsed_err = parse_oioi_envelope_str_with_error::<OiOiCreateTicketResponse>(
            reqwest::StatusCode::FORBIDDEN,
            unverified_body,
        )
        .expect_err("403 envelope error");
        assert_eq!(
            parsed_err.code.as_deref(),
            Some("email_verification_required")
        );
        assert!(parsed_err.message.contains("认证当前账号邮箱"));

        let inbox_json = r#"{
            "success": true,
            "data": {
                "unreadCount": 2,
                "email": "alice@example.test",
                "emailVerified": true,
                "tickets": [{
                    "id": 9,
                    "ticketNo": "TK-20261202-AAAAAA",
                    "category": "billing",
                    "content": "对公转账开票申请",
                    "status": "replied",
                    "adminReply": "已收到您的开票申请，请查收邮件。",
                    "repliedAt": "2026-12-02T10:00:00Z",
                    "userUnread": true,
                    "createdAt": "2026-12-02T09:00:00Z",
                    "updatedAt": "2026-12-02T10:00:00Z"
                }],
                "broadcasts": [{
                    "id": 3,
                    "title": "系统维护通知",
                    "content": "欢迎使用桌面端工单",
                    "unread": true,
                    "createdAt": "2026-12-02T08:00:00Z"
                }]
            }
        }"#;
        let inbox: OiOiPortalInboxResponse =
            parse_oioi_envelope_str_with_error(reqwest::StatusCode::OK, inbox_json)
                .expect("portal inbox envelope");
        assert_eq!(inbox.unread_count, 2);
        assert!(inbox.email_verified);
        assert_eq!(inbox.tickets[0].category, "billing");
        assert!(inbox.tickets[0].user_unread);
        assert!(inbox.broadcasts[0].unread);
    }

    #[test]
    fn parses_portal_invites_envelope_and_resolves_fallback_url() {
        let invites_json = r#"{
            "success": true,
            "data": {
                "inviteCode": "CDX-888",
                "inviteUrl": "",
                "commissionRateBps": 500,
                "commissionRechargeLimit": 3,
                "exchangeRate": 100,
                "cashPayoutRatioBps": 5000,
                "inviteeCount": 4,
                "rewardPoints": 648000,
                "totalEarnedPoints": 648000,
                "rebateBalanceFen": 6480,
                "totalEarnedFen": 6480,
                "cashPayoutPreviewFen": 3240,
                "activeClaim": { "claimNo": "CLM-1" },
                "recentClaims": [],
                "records": [
                    {
                        "kind": "codex_subscription",
                        "username": "alice",
                        "planName": "黑金月卡",
                        "rewardPoints": 199000,
                        "rechargeFen": 39800,
                        "rebateFen": 1990,
                        "rateBps": 500,
                        "createdAt": "2026-12-20T10:00:00Z"
                    },
                    {
                        "kind": "recharge",
                        "username": "bob",
                        "rechargePoints": 100000,
                        "rewardPoints": 5000,
                        "rechargeFen": 10000,
                        "rebateFen": 500,
                        "rateBps": 500,
                        "createdAt": "2026-12-19T08:00:00Z"
                    },
                    {
                        "kind": "register",
                        "username": "carol",
                        "createdAt": "2026-12-18T06:00:00Z"
                    }
                ]
            }
        }"#;
        let parsed: OiOiPortalInvitesResponse =
            parse_oioi_envelope_str_with_error(reqwest::StatusCode::OK, invites_json)
                .expect("portal invites envelope");
        assert_eq!(parsed.invite_code, "CDX-888");
        assert_eq!(parsed.commission_rate_bps, 500);
        assert_eq!(parsed.commission_recharge_limit, 3);
        assert_eq!(parsed.invitee_count, 4);
        assert_eq!(parsed.rebate_balance_fen, 6480);
        assert_eq!(parsed.total_earned_fen, 6480);
        assert_eq!(parsed.cash_payout_ratio_bps, 5000);
        assert_eq!(parsed.cash_payout_preview_fen, 3240);
        assert_eq!(parsed.records.len(), 3);
        assert_eq!(parsed.records[0].kind, "codex_subscription");
        assert_eq!(parsed.records[0].plan_name.as_deref(), Some("黑金月卡"));
        assert_eq!(parsed.records[0].rebate_fen, 1990);
        assert_eq!(parsed.records[1].kind, "recharge");
        assert_eq!(parsed.records[1].recharge_fen, 10000);
        assert_eq!(parsed.records[2].kind, "register");
        assert_eq!(parsed.records[2].plan_name, None);
        assert_eq!(parsed.records[2].rebate_fen, 0);

        assert_eq!(
            resolve_portal_invite_url("https://www.oioiai.net/?ref=CUSTOM", "CDX-888"),
            "https://www.oioiai.net/?ref=CUSTOM"
        );
        assert_eq!(
            resolve_portal_invite_url("   ", "A&B=1 2"),
            "https://oioibot.com/?ref=A%26B%3D1+2"
        );
        assert_eq!(resolve_portal_invite_url("", "  "), "");
    }

    #[test]
    fn parses_desktop_app_plist_and_windows_appx_safely() {
        let plist_codex = r#"{
            "CFBundleDisplayName": "ChatGPT",
            "CFBundleIdentifier": "com.openai.codex",
            "CFBundleShortVersionString": "26.1120.50957"
        }"#;
        let parsed =
            parse_macos_info_plist_json(plist_codex, Path::new("/Applications/ChatGPT.app"), false)
                .expect("macos plist parsed");
        assert!(parsed.installed);
        assert!(parsed.supported);
        assert!(parsed.has_bundled_codex);
        assert_eq!(parsed.app_name.as_deref(), Some("ChatGPT"));
        assert_eq!(parsed.version.as_deref(), Some("26.1120.50957"));
        assert_eq!(
            parsed.launch_target.as_deref(),
            Some("/Applications/ChatGPT.app")
        );

        let plist_legacy_chat = r#"{
            "CFBundleName": "ChatGPT",
            "CFBundleIdentifier": "com.openai.chat",
            "CFBundleShortVersionString": "1.2024.300"
        }"#;
        let legacy = parse_macos_info_plist_json(
            plist_legacy_chat,
            Path::new("/Applications/ChatGPT.app"),
            false,
        )
        .expect("legacy chat plist parsed");
        assert!(legacy.installed);
        assert!(!legacy.has_bundled_codex);

        let single_appx = r#"{"Name":"OpenAI.Codex","Version":"26.1120.0.0","InstallLocation":"C:\\Program Files\\WindowsApps\\OpenAI.Codex","PackageFamilyName":"OpenAI.Codex_2p2nqsd0c76g0"}"#;
        let parsed_single = parse_windows_appx_json(single_appx);
        assert_eq!(parsed_single.len(), 1);
        assert_eq!(parsed_single[0].name, "OpenAI.Codex");

        let array_appx = r#"[
            {"Name":"OpenAI.ChatGPT-Desktop","Version":"1.2025.0.0","InstallLocation":"C:\\Apps\\ChatGPT","PackageFamilyName":"OpenAI.ChatGPT-Desktop_2p2nqsd0c76g0"},
            {"Name":"OpenAI.Codex","Version":"26.1120.0.0","InstallLocation":"C:\\Apps\\Codex","PackageFamilyName":"OpenAI.Codex_2p2nqsd0c76g0"}
        ]"#;
        assert_eq!(parse_windows_appx_json(array_appx).len(), 2);
        assert!(parse_windows_appx_json("").is_empty());

        assert!(is_safe_windows_apps_folder_target(
            "shell:AppsFolder\\OpenAI.Codex_2p2nqsd0c76g0!App"
        ));
        assert!(!is_safe_windows_apps_folder_target(
            "shell:AppsFolder\\OpenAI.Codex!App & calc.exe"
        ));
        assert!(!is_safe_windows_apps_folder_target("C:\\Windows\\calc.exe"));
    }

    #[test]
    fn windows_appx_selection_skips_runtime_frameworks_and_prefers_main_package() {
        let runtime_first_json = r#"[
            {
                "Name": "OpenAI.CodexPrimaryRuntime.v26-1213-1200-0",
                "Version": "26.1213.1200.0",
                "InstallLocation": "C:\\Program Files\\WindowsApps\\OpenAI.CodexPrimaryRuntime.v26-1213-1200-0_26.1213.1200.0_x64__3k8sg7r9htsxt",
                "PackageFamilyName": "OpenAI.CodexPrimaryRuntime.v26-1213-1200-0_3k8sg7r9htsxt",
                "IsFramework": false,
                "IsResourcePackage": false,
                "IsBundle": false
            },
            {
                "Name": "OpenAI.CodexPrimaryRuntime.v26-1213-1200-0",
                "Version": "26.1213.1200.0",
                "InstallLocation": "C:\\Program Files\\WindowsApps\\runtime-fw",
                "PackageFamilyName": "OpenAI.CodexPrimaryRuntime.v26-1213-1200-0_3k8sg7r9htsxt",
                "IsFramework": true,
                "IsResourcePackage": false,
                "IsBundle": false
            },
            {
                "Name": "OpenAI.Codex",
                "Version": "26.1213.1200.0",
                "InstallLocation": "C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1213.1200.0_x64__3k8sg7r9htsxt",
                "PackageFamilyName": "OpenAI.Codex_3k8sg7r9htsxt",
                "IsFramework": false,
                "IsResourcePackage": false,
                "IsBundle": false
            }
        ]"#;
        let selected = select_best_windows_appx_status(parse_windows_appx_json(runtime_first_json))
            .expect("should select main OpenAI.Codex package");
        assert_eq!(selected.bundle_id.as_deref(), Some("OpenAI.Codex"));
        assert_eq!(selected.app_name.as_deref(), Some("Codex"));
        assert!(selected.has_bundled_codex);
        assert_eq!(
            selected.launch_target.as_deref(),
            Some("shell:AppsFolder\\OpenAI.Codex_3k8sg7r9htsxt!App")
        );

        let runtime_and_chatgpt_json = r#"[
            {
                "Name": "OpenAI.CodexPrimaryRuntime.v26-1213-1200-0",
                "Version": "26.1213.1200.0",
                "InstallLocation": null,
                "PackageFamilyName": "OpenAI.CodexPrimaryRuntime.v26-1213-1200-0_3k8sg7r9htsxt",
                "IsFramework": null
            },
            {
                "Name": "OpenAI.ChatGPT-Desktop",
                "Version": "1.2025.0.0",
                "InstallLocation": "C:\\Program Files\\WindowsApps\\OpenAI.ChatGPT-Desktop_1.2025.0.0_x64__2p2nqsd0c76g0",
                "PackageFamilyName": "OpenAI.ChatGPT-Desktop_2p2nqsd0c76g0"
            }
        ]"#;
        let parsed_with_nulls = parse_windows_appx_json(runtime_and_chatgpt_json);
        assert_eq!(parsed_with_nulls.len(), 2);
        let fallback_chatgpt = select_best_windows_appx_status(parsed_with_nulls)
            .expect("should fall back to ChatGPT");
        assert_eq!(
            fallback_chatgpt.bundle_id.as_deref(),
            Some("OpenAI.ChatGPT-Desktop")
        );

        let runtime_only_json = r#"[
            {
                "Name": "OpenAI.CodexPrimaryRuntime.v26-1213-1200-0",
                "Version": "26.1213.1200.0",
                "InstallLocation": "C:\\Program Files\\WindowsApps\\runtime",
                "PackageFamilyName": "OpenAI.CodexPrimaryRuntime.v26-1213-1200-0_3k8sg7r9htsxt"
            }
        ]"#;
        assert!(
            select_best_windows_appx_status(parse_windows_appx_json(runtime_only_json)).is_none()
        );

        let temp = tempfile::tempdir().expect("tempdir");
        let framework_dir = temp.path().join("fw");
        let no_app_dir = temp.path().join("noapp");
        let main_dir = temp.path().join("main");
        std::fs::create_dir_all(&framework_dir).expect("mkdir fw");
        std::fs::create_dir_all(&no_app_dir).expect("mkdir noapp");
        std::fs::create_dir_all(&main_dir).expect("mkdir main");
        std::fs::write(
            framework_dir.join("AppxManifest.xml"),
            "<Package><Properties><Framework>true</Framework></Properties><Applications><Application Id=\"App\" /></Applications></Package>",
        )
        .expect("write fw manifest");
        std::fs::write(
            no_app_dir.join("AppxManifest.xml"),
            "<Package><Properties><Framework>false</Framework></Properties></Package>",
        )
        .expect("write noapp manifest");
        std::fs::write(
            main_dir.join("AppxManifest.xml"),
            "<Package><Applications><Application Id=\"OpenAICodexApp\" /></Applications></Package>",
        )
        .expect("write main manifest");

        let manifest_candidates = vec![
            WindowsAppxCandidate {
                name: "OpenAI.Codex".to_string(),
                version: "26.9999.0.0".to_string(),
                install_location: framework_dir.to_string_lossy().into_owned(),
                package_family_name: "OpenAI.Codex_fw".to_string(),
                is_framework: false,
                is_resource_package: false,
                is_bundle: false,
            },
            WindowsAppxCandidate {
                name: "OpenAI.Codex".to_string(),
                version: "26.9999.0.0".to_string(),
                install_location: no_app_dir.to_string_lossy().into_owned(),
                package_family_name: "OpenAI.Codex_noapp".to_string(),
                is_framework: false,
                is_resource_package: false,
                is_bundle: false,
            },
            WindowsAppxCandidate {
                name: "OpenAI.Codex".to_string(),
                version: "26.900.0.0".to_string(),
                install_location: main_dir.to_string_lossy().into_owned(),
                package_family_name: "OpenAI.Codex_main".to_string(),
                is_framework: false,
                is_resource_package: false,
                is_bundle: false,
            },
            WindowsAppxCandidate {
                name: "OpenAI.Codex".to_string(),
                version: "26.1213.1200.0".to_string(),
                install_location: main_dir.to_string_lossy().into_owned(),
                package_family_name: "OpenAI.Codex_latest".to_string(),
                is_framework: false,
                is_resource_package: false,
                is_bundle: false,
            },
        ];
        let picked = select_best_windows_appx_status(manifest_candidates)
            .expect("should exclude framework/no-app manifests and pick higher version");
        assert_eq!(picked.version.as_deref(), Some("26.1213.1200.0"));
        assert_eq!(
            picked.launch_target.as_deref(),
            Some("shell:AppsFolder\\OpenAI.Codex_latest!OpenAICodexApp")
        );
    }

    #[test]
    fn validates_desktop_installer_manifest_urls_filenames_and_bounds() {
        let r2_base = "https://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev";
        let sample_sha = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

        assert_eq!(
            desktop_installer_platform_key("macos", "aarch64"),
            Some("macos-arm64")
        );
        assert_eq!(
            desktop_installer_platform_key("windows", "x86_64"),
            Some("windows-x64")
        );
        assert_eq!(
            desktop_installer_platform_key("windows", "aarch64"),
            Some("windows-arm64")
        );
        assert_eq!(desktop_installer_platform_key("macos", "x86_64"), None);
        assert_eq!(desktop_installer_platform_key("linux", "x86_64"), None);
        let rosetta_arch = resolve_effective_host_arch("macos", "x86_64", true);
        assert_eq!(rosetta_arch, "aarch64");
        assert_eq!(
            desktop_installer_platform_key("macos", rosetta_arch),
            Some("macos-arm64")
        );
        let intel_arch = resolve_effective_host_arch("macos", "x86_64", false);
        assert_eq!(intel_arch, "x86_64");
        assert_eq!(desktop_installer_platform_key("macos", intel_arch), None);
        assert_eq!(
            resolve_effective_host_arch("windows", "x86_64", true),
            "x86_64"
        );
        let intel_msg = unsupported_desktop_installer_message("macos", "x86_64");
        assert!(intel_msg.contains("Intel"));
        assert!(!intel_msg.contains("官网下载"));
        let linux_msg = unsupported_desktop_installer_message("linux", "x86_64");
        assert!(!linux_msg.contains("官网下载"));

        assert!(is_trusted_installer_url(
            "https://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev/releases/chatgpt-desktop/1/ChatGPT-macos-arm64.dmg",
            r2_base
        ));
        assert!(is_trusted_installer_url(
            "https://dl.oioibot.com/releases/chatgpt-desktop/1/ChatGPT-macos-arm64.dmg",
            r2_base
        ));
        assert!(is_trusted_installer_url(
            "https://oioiart.com/a.dmg",
            r2_base
        ));
        assert!(!is_trusted_installer_url(
            "http://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev/a.dmg",
            r2_base
        ));
        assert!(!is_trusted_installer_url(
            "https://pub-evil.r2.dev/a.dmg",
            r2_base
        ));
        assert!(!is_trusted_installer_url("https://evil.com/a.dmg", r2_base));
        assert!(!is_trusted_installer_url(
            "https://user:pass@dl.oioibot.com/a.dmg",
            r2_base
        ));

        assert_eq!(
            sanitize_installer_filename("ChatGPT-macos-arm64.dmg", "macos-arm64").unwrap(),
            "ChatGPT-macos-arm64.dmg"
        );
        assert_eq!(
            sanitize_installer_filename("ChatGPT-windows-x64.msix", "windows-x64").unwrap(),
            "ChatGPT-windows-x64.msix"
        );
        assert!(sanitize_installer_filename("../evil.dmg", "macos-arm64").is_err());
        assert!(sanitize_installer_filename("sub/ChatGPT.dmg", "macos-arm64").is_err());
        assert!(sanitize_installer_filename("ChatGPT.exe", "macos-arm64").is_err());
        assert!(sanitize_installer_filename("ChatGPT.dmg", "windows-x64").is_err());

        let valid_manifest = serde_json::json!({
            "schemaVersion": 1,
            "officialDownloadUrl": "https://chatgpt.com/download",
            "platforms": {
                "macos-arm64": {
                    "version": "26.1123.101703",
                    "filename": "ChatGPT-macos-arm64.dmg",
                    "url": "https://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev/releases/chatgpt-desktop/26.1123.101703/ChatGPT-macos-arm64.dmg",
                    "size": 524750111u64,
                    "sha256": sample_sha,
                    "updatedAt": "2026-12-04T05:00:00Z"
                },
                "windows-x64": {
                    "version": "26.1123.101703",
                    "filename": "ChatGPT-windows-x64.msix",
                    "url": "https://dl.oioibot.com/releases/chatgpt-desktop/26.1123.101703/ChatGPT-windows-x64.msix",
                    "size": 735827743u64,
                    "sha256": sample_sha
                }
            }
        })
        .to_string();

        let mac =
            select_desktop_installer_info(&valid_manifest, "macos", "aarch64", r2_base).unwrap();
        assert!(mac.available);
        assert_eq!(mac.source, "r2");
        assert_eq!(mac.platform_key.as_deref(), Some("macos-arm64"));
        assert_eq!(mac.version.as_deref(), Some("26.1123.101703"));
        assert_eq!(mac.size, Some(524750111));

        let win_arm =
            select_desktop_installer_info(&valid_manifest, "windows", "aarch64", r2_base).unwrap();
        assert!(!win_arm.available);
        assert_eq!(win_arm.source, "official");
        assert_eq!(win_arm.fallback_url, "https://chatgpt.com/download");

        let intel_mac =
            select_desktop_installer_info(&valid_manifest, "macos", "x86_64", r2_base).unwrap();
        assert!(!intel_mac.available);
        assert_eq!(intel_mac.source, "official");

        let bad_sha_manifest = serde_json::json!({
            "platforms": {
                "macos-arm64": {
                    "version": "26.1123.101703",
                    "filename": "ChatGPT-macos-arm64.dmg",
                    "url": "https://dl.oioibot.com/ChatGPT.dmg",
                    "size": 524750111u64,
                    "sha256": "invalid"
                }
            }
        })
        .to_string();
        assert!(
            select_desktop_installer_info(&bad_sha_manifest, "macos", "aarch64", r2_base).is_err()
        );

        let too_small_manifest = serde_json::json!({
            "platforms": {
                "macos-arm64": {
                    "version": "26.1123.101703",
                    "filename": "ChatGPT-macos-arm64.dmg",
                    "url": "https://dl.oioibot.com/ChatGPT.dmg",
                    "size": 1024u64,
                    "sha256": sample_sha
                }
            }
        })
        .to_string();
        assert!(
            select_desktop_installer_info(&too_small_manifest, "macos", "aarch64", r2_base)
                .is_err()
        );
    }

    #[test]
    fn apply_model_catalog_to_settings_places_default_first_and_preserves_siblings() {
        let mut settings = json!({
            "auth": { "OPENAI_API_KEY": "sk-test" },
            "modelCatalog": {
                "officialSpeedTiers": true,
                "autoReviewModel": "gpt-5.3-codex",
                "models": [
                    { "model": "gpt-6-astra" }
                ]
            }
        });

        let (ids, changed) = apply_model_catalog_to_settings(
            &mut settings,
            "gemini-4-carbon",
            Some(vec![
                json!({
                    "model": "gpt-6-astra",
                    "displayName": "gpt-6-astra",
                    "contextWindow": 272000,
                    "rowId": "view-only-row-1"
                }),
                json!({
                    "model": "gemini-4-carbon",
                    "displayName": "Gemini 4 Carbon",
                    "contextWindow": 1048576,
                    "reasoningLevels": ["low", "medium", "high"],
                    "extraNoise": "drop-me"
                }),
                json!({
                    "model": "gpt-6-astra",
                    "displayName": "duplicate-ignored"
                }),
            ]),
        )
        .expect("apply non-empty catalog");

        assert!(changed);
        assert_eq!(ids, vec!["gemini-4-carbon", "gpt-6-astra"]);
        assert_eq!(settings["modelCatalog"]["officialSpeedTiers"], json!(true));
        assert_eq!(
            settings["modelCatalog"]["autoReviewModel"],
            json!("gpt-5.3-codex")
        );
        let models = settings["modelCatalog"]["models"].as_array().unwrap();
        assert_eq!(models.len(), 2);
        assert_eq!(models[0]["model"], json!("gemini-4-carbon"));
        assert!(models[0].get("extraNoise").is_none());
        assert_eq!(models[1]["model"], json!("gpt-6-astra"));
        assert!(models[1].get("rowId").is_none());

        // Same payload again should report changed = false
        let (_, changed_again) = apply_model_catalog_to_settings(
            &mut settings,
            "gemini-4-carbon",
            Some(vec![
                json!({
                    "model": "gemini-4-carbon",
                    "displayName": "Gemini 4 Carbon",
                    "contextWindow": 1048576,
                    "reasoningLevels": ["low", "medium", "high"]
                }),
                json!({
                    "model": "gpt-6-astra",
                    "displayName": "gpt-6-astra",
                    "contextWindow": 272000
                }),
            ]),
        )
        .expect("reapply same catalog");
        assert!(!changed_again);

        // Clearing models preserves non-models keys
        let (cleared_ids, cleared_changed) =
            apply_model_catalog_to_settings(&mut settings, "gpt-6-astra", None)
                .expect("clear catalog");
        assert!(cleared_ids.is_empty());
        assert!(cleared_changed);
        assert!(settings["modelCatalog"].get("models").is_none());
        assert_eq!(settings["modelCatalog"]["officialSpeedTiers"], json!(true));

        // When only models existed, clearing removes empty modelCatalog object
        let mut minimal = json!({
            "modelCatalog": {
                "models": [{ "model": "gpt-6-astra" }]
            }
        });
        let (_, minimal_changed) =
            apply_model_catalog_to_settings(&mut minimal, "gpt-6-astra", Some(vec![]))
                .expect("clear empty wrapper");
        assert!(minimal_changed);
        assert!(minimal.get("modelCatalog").is_none());
    }

    #[test]
    fn apply_model_catalog_inserts_missing_default_at_index_zero() {
        let mut settings = json!({});
        let (ids, changed) = apply_model_catalog_to_settings(
            &mut settings,
            "claude-opus-5-5",
            Some(vec![json!({ "model": "gpt-6-astra" })]),
        )
        .expect("apply catalog with missing default");
        assert!(changed);
        assert_eq!(ids, vec!["claude-opus-5-5", "gpt-6-astra"]);
        assert!(settings["modelCatalog"]["models"][0]
            .get("reasoningLevels")
            .is_none());

        let mut codex_settings = json!({});
        let (codex_ids, codex_changed) = apply_model_catalog_to_settings(
            &mut codex_settings,
            "gpt-6.3-astra",
            Some(vec![json!({ "model": "claude-opus-5-5" })]),
        )
        .expect("apply codex catalog with missing default");
        assert!(codex_changed);
        assert_eq!(codex_ids, vec!["gpt-6.3-astra", "claude-opus-5-5"]);
        assert_eq!(
            codex_settings["modelCatalog"]["models"][0]["reasoningLevels"],
            json!(["low", "medium", "high", "xhigh", "max", "ultra"])
        );
    }

    #[test]
    fn is_codex_ultra_default_model_classifies_codex_vs_non_codex() {
        assert!(is_codex_ultra_default_model("gpt-6.3-astra"));
        assert!(is_codex_ultra_default_model("openai/gpt-5.4"));
        assert!(is_codex_ultra_default_model("gpt-5.3-codex"));
        assert!(is_codex_ultra_default_model("o3"));
        assert!(is_codex_ultra_default_model("o4-mini"));
        assert!(!is_codex_ultra_default_model("gpt-image-1"));
        assert!(!is_codex_ultra_default_model("claude-opus-5-5"));
        assert!(!is_codex_ultra_default_model("gemini-4-carbon"));
        assert!(!is_codex_ultra_default_model("deepseek-v4-pro"));
    }

    #[test]
    fn save_model_config_request_defaults_preserve_active_provider_false() {
        let minimal: OiOiSaveModelConfigRequest =
            serde_json::from_value(json!({ "defaultModel": "gpt-6-sol" }))
                .expect("deserialize minimal save request");
        assert!(!minimal.preserve_active_provider);

        let preserved: OiOiSaveModelConfigRequest = serde_json::from_value(json!({
            "defaultModel": "gpt-6-sol",
            "preserveActiveProvider": true
        }))
        .expect("deserialize preserved save request");
        assert!(preserved.preserve_active_provider);
    }

    #[test]
    fn loopback_and_proxy_placeholder_helpers_cover_edge_cases() {
        assert!(is_loopback_gateway_url("http://127.0.0.1:15721/v1"));
        assert!(is_loopback_gateway_url("http://localhost:15721/v1"));
        assert!(is_loopback_gateway_url("http://[::1]:15721/v1"));
        assert!(is_loopback_gateway_url("http://app.localhost:8080/v1"));
        assert!(!is_loopback_gateway_url("https://api.oioibot.com/v1"));
        assert!(!is_loopback_gateway_url(""));

        assert!(is_proxy_placeholder_key("PROXY_MANAGED"));
        assert!(is_proxy_placeholder_key("sk-PROXY_MANAGED"));
        assert!(!is_proxy_placeholder_key("sk-realkey123456"));
    }

    fn make_test_session(refresh_token: &str) -> OiOiSession {
        OiOiSession {
            origin: "https://oioiart.com".to_string(),
            access_token: "test-access".to_string(),
            refresh_token: refresh_token.to_string(),
            expires_at: 9_999_999_999,
            user: OiOiUserSummary {
                id: 42,
                username: "tester".to_string(),
                display_name: "Tester".to_string(),
                avatar: None,
                role: "member".to_string(),
                email: "tester@example.test".to_string(),
                email_verified: true,
            },
            desktop_zh_entitlement: None,
            desktop_zh_entitlement_sig: None,
        }
    }

    #[test]
    fn desktop_zh_entitlement_signature_rejects_missing_and_tampered_state() {
        assert!(!is_desktop_zh_launch_authorized_for_session(None));

        let mut session = make_test_session("rt-secret-1");
        assert!(!is_desktop_zh_launch_authorized_for_session(Some(&session)));

        // Valid signature while locked under paywall remains unauthorized.
        apply_desktop_zh_entitlement_to_session(
            &mut session,
            OiOiDesktopZhEntitlement::default_locked(),
        );
        assert!(verify_desktop_zh_entitlement_sig(&session));
        assert!(!is_desktop_zh_launch_authorized_for_session(Some(&session)));

        // Direct JSON edits without valid signature must fail.
        if let Some(ent) = session.desktop_zh_entitlement.as_mut() {
            ent.unlocked = true;
        }
        assert!(!verify_desktop_zh_entitlement_sig(&session));
        assert!(!is_desktop_zh_launch_authorized_for_session(Some(&session)));

        if let Some(ent) = session.desktop_zh_entitlement.as_mut() {
            ent.unlocked = false;
            ent.paywall_enabled = false;
        }
        assert!(!verify_desktop_zh_entitlement_sig(&session));
        assert!(!is_desktop_zh_launch_authorized_for_session(Some(&session)));
    }

    #[test]
    fn desktop_zh_entitlement_signature_allows_signed_unlock_and_handles_revoke_and_rotation() {
        let mut session = make_test_session("rt-secret-initial");
        let mut unlocked_ent = OiOiDesktopZhEntitlement::default_locked();
        unlocked_ent.unlocked = true;
        unlocked_ent.source = "purchase".to_string();

        apply_desktop_zh_entitlement_to_session(&mut session, unlocked_ent.clone());
        assert!(verify_desktop_zh_entitlement_sig(&session));
        assert!(is_desktop_zh_launch_authorized_for_session(Some(&session)));

        // Copy-pasting signed session fields to another user or refresh token fails verification.
        let mut forged_user = session.clone();
        forged_user.user.id = 99;
        assert!(!verify_desktop_zh_entitlement_sig(&forged_user));
        assert!(!is_desktop_zh_launch_authorized_for_session(Some(
            &forged_user
        )));

        let mut rotated = session.clone();
        rotated.refresh_token = "rt-secret-rotated".to_string();
        assert!(!verify_desktop_zh_entitlement_sig(&rotated));
        apply_desktop_zh_entitlement_to_session(&mut rotated, unlocked_ent);
        assert!(is_desktop_zh_launch_authorized_for_session(Some(&rotated)));

        // Free mode (paywall disabled) with valid signature authorizes launch.
        let mut free_mode = OiOiDesktopZhEntitlement::default_locked();
        free_mode.paywall_enabled = false;
        apply_desktop_zh_entitlement_to_session(&mut session, free_mode);
        assert!(is_desktop_zh_launch_authorized_for_session(Some(&session)));

        // Admin revocation revokes launch authorization immediately.
        apply_desktop_zh_entitlement_to_session(
            &mut session,
            OiOiDesktopZhEntitlement::default_locked(),
        );
        assert!(verify_desktop_zh_entitlement_sig(&session));
        assert!(!is_desktop_zh_launch_authorized_for_session(Some(&session)));
    }

    struct SyncTestHome {
        _dir: tempfile::TempDir,
        saved: Vec<(&'static str, Option<std::ffi::OsString>)>,
    }

    impl SyncTestHome {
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
            crate::settings::reload_settings().expect("reload test settings");
            Self { _dir: dir, saved }
        }
    }

    impl Drop for SyncTestHome {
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

    fn make_codex_official_provider() -> Provider {
        let mut official = Provider::with_id(
            crate::database::CODEX_OFFICIAL_PROVIDER_ID.to_string(),
            "Codex Official".to_string(),
            json!({ "auth": {}, "config": "" }),
            None,
        );
        official.category = Some("official".to_string());
        official
    }

    #[test]
    #[serial_test::serial]
    fn sync_provider_preserve_current_does_not_hijack_codex_official() {
        let _home = SyncTestHome::new();
        let db = std::sync::Arc::new(crate::database::Database::memory().expect("memory db"));
        let official = make_codex_official_provider();
        db.save_provider(&AppType::Codex, &official)
            .expect("save codex-official");
        let state = AppState::new(db);

        // Initial managed creation activates oioi-managed.
        let first = sync_provider_core(
            &state,
            SyncProviderParams {
                base_url: "https://api.oioibot.com/v1",
                site_url: "https://api.oioibot.com",
                api_key: "sk-initial-001",
                forced_model: None,
                fallback_model: "gpt-5.3-codex",
                activation: SyncProviderActivation::ForceActivate,
            },
        )
        .expect("initial sync");
        assert!(first.managed_active);
        assert_eq!(
            ProviderService::current(&state, AppType::Codex).unwrap(),
            OIOI_MANAGED_PROVIDER_ID
        );

        // User switches to Codex Official.
        ProviderService::switch(
            &state,
            AppType::Codex,
            crate::database::CODEX_OFFICIAL_PROVIDER_ID,
        )
        .expect("switch to codex-official");
        assert_eq!(
            ProviderService::current(&state, AppType::Codex).unwrap(),
            crate::database::CODEX_OFFICIAL_PROVIDER_ID
        );

        // In-flight or remount bootstrap completes afterwards with PreserveExistingCurrent:
        // DB row must be refreshed, but Codex Official must remain active and live files untouched.
        let outcome = sync_provider_core(
            &state,
            SyncProviderParams {
                base_url: "https://new-relay.oioibot.com/v1",
                site_url: "https://new-relay.oioibot.com",
                api_key: "sk-refreshed-999",
                forced_model: None,
                fallback_model: "gpt-6-new",
                activation: SyncProviderActivation::PreserveExistingCurrent,
            },
        )
        .expect("preserve current sync");

        assert!(!outcome.switched_to_managed);
        assert!(!outcome.managed_active);
        assert_eq!(
            ProviderService::current(&state, AppType::Codex).unwrap(),
            crate::database::CODEX_OFFICIAL_PROVIDER_ID
        );

        let managed_row = state
            .db
            .get_provider_by_id(OIOI_MANAGED_PROVIDER_ID, &AppType::Codex)
            .unwrap()
            .expect("managed row exists");
        assert_eq!(
            managed_row.settings_config.pointer("/auth/OPENAI_API_KEY"),
            Some(&json!("sk-refreshed-999"))
        );
        let managed_toml = managed_row
            .settings_config
            .get("config")
            .and_then(Value::as_str)
            .unwrap_or("");
        assert!(managed_toml.contains("https://new-relay.oioibot.com/v1"));

        let live_config = std::fs::read_to_string(crate::codex_config::get_codex_config_path())
            .unwrap_or_default();
        assert!(
            !live_config.contains("new-relay.oioibot.com")
                && !live_config.contains("sk-refreshed-999"),
            "live config.toml must not be overwritten while codex-official is active: {live_config}"
        );
        let auth_path = crate::codex_config::get_codex_auth_path();
        if auth_path.exists() {
            let live_auth = std::fs::read_to_string(auth_path).unwrap_or_default();
            assert!(
                !live_auth.contains("sk-refreshed-999"),
                "live auth.json must not receive managed key while codex-official is active"
            );
        }
    }

    #[test]
    #[serial_test::serial]
    fn sync_provider_preserve_current_updates_live_when_managed_active() {
        let _home = SyncTestHome::new();
        let db = std::sync::Arc::new(crate::database::Database::memory().expect("memory db"));
        let state = AppState::new(db);

        sync_provider_core(
            &state,
            SyncProviderParams {
                base_url: "https://api.oioibot.com/v1",
                site_url: "https://api.oioibot.com",
                api_key: "sk-initial-001",
                forced_model: None,
                fallback_model: "gpt-5.3-codex",
                activation: SyncProviderActivation::ForceActivate,
            },
        )
        .expect("initial sync");

        let outcome = sync_provider_core(
            &state,
            SyncProviderParams {
                base_url: "https://updated.oioibot.com/v1",
                site_url: "https://updated.oioibot.com",
                api_key: "sk-updated-222",
                forced_model: None,
                fallback_model: "gpt-5.3-codex",
                activation: SyncProviderActivation::PreserveExistingCurrent,
            },
        )
        .expect("update managed live");

        assert!(!outcome.switched_to_managed);
        assert!(outcome.managed_active);
        assert_eq!(
            ProviderService::current(&state, AppType::Codex).unwrap(),
            OIOI_MANAGED_PROVIDER_ID
        );

        let live_config = std::fs::read_to_string(crate::codex_config::get_codex_config_path())
            .expect("live config.toml exists");
        assert!(live_config.contains("https://updated.oioibot.com/v1"));
        assert!(
            live_config.contains("sk-updated-222"),
            "live config.toml must contain updated experimental_bearer_token: {live_config}"
        );
    }

    #[test]
    #[serial_test::serial]
    fn sync_provider_force_activate_switches_back_to_managed() {
        let _home = SyncTestHome::new();
        let db = std::sync::Arc::new(crate::database::Database::memory().expect("memory db"));
        let official = make_codex_official_provider();
        db.save_provider(&AppType::Codex, &official)
            .expect("save codex-official");
        let state = AppState::new(db);

        sync_provider_core(
            &state,
            SyncProviderParams {
                base_url: "https://api.oioibot.com/v1",
                site_url: "https://api.oioibot.com",
                api_key: "sk-initial-001",
                forced_model: None,
                fallback_model: "gpt-5.3-codex",
                activation: SyncProviderActivation::ForceActivate,
            },
        )
        .expect("initial sync");

        ProviderService::switch(
            &state,
            AppType::Codex,
            crate::database::CODEX_OFFICIAL_PROVIDER_ID,
        )
        .expect("switch to codex-official");

        let outcome = sync_provider_core(
            &state,
            SyncProviderParams {
                base_url: "https://api.oioibot.com/v1",
                site_url: "https://api.oioibot.com",
                api_key: "sk-relogin-333",
                forced_model: None,
                fallback_model: "gpt-5.3-codex",
                activation: SyncProviderActivation::ForceActivate,
            },
        )
        .expect("force activate on explicit login");

        assert!(outcome.switched_to_managed);
        assert!(outcome.managed_active);
        assert_eq!(
            ProviderService::current(&state, AppType::Codex).unwrap(),
            OIOI_MANAGED_PROVIDER_ID
        );
    }

    #[test]
    #[serial_test::serial]
    fn sync_provider_preserve_current_activates_when_managed_created_first_time() {
        let _home = SyncTestHome::new();
        let db = std::sync::Arc::new(crate::database::Database::memory().expect("memory db"));
        let official = make_codex_official_provider();
        db.save_provider(&AppType::Codex, &official)
            .expect("save codex-official");
        db.set_current_provider(&AppType::Codex, crate::database::CODEX_OFFICIAL_PROVIDER_ID)
            .expect("set current db");
        crate::settings::set_current_provider(
            &AppType::Codex,
            Some(crate::database::CODEX_OFFICIAL_PROVIDER_ID),
        )
        .expect("set current settings");
        let state = AppState::new(db);

        let outcome = sync_provider_core(
            &state,
            SyncProviderParams {
                base_url: "https://api.oioibot.com/v1",
                site_url: "https://api.oioibot.com",
                api_key: "sk-first-time-444",
                forced_model: None,
                fallback_model: "gpt-5.3-codex",
                activation: SyncProviderActivation::PreserveExistingCurrent,
            },
        )
        .expect("first time creation sync");

        assert!(outcome.switched_to_managed);
        assert!(outcome.managed_active);
        assert_eq!(
            ProviderService::current(&state, AppType::Codex).unwrap(),
            OIOI_MANAGED_PROVIDER_ID
        );
    }

    #[test]
    fn oauth_authorize_url_includes_agent_channel_only_when_requested() {
        let official_url = build_oauth_authorize_url(
            "https://oioiart.com",
            "http://127.0.0.1:43210/callback",
            "state-1",
            "challenge-1",
            false,
        )
        .expect("official authorize url");
        let official_params: HashMap<String, String> =
            official_url.query_pairs().into_owned().collect();
        assert_eq!(
            official_params.get("client_id").map(String::as_str),
            Some("oioi-codex")
        );
        assert!(!official_params.contains_key("channel"));

        let agent_url = build_oauth_authorize_url(
            "https://oioiart.com",
            "http://127.0.0.1:43210/callback",
            "state-2",
            "challenge-2",
            true,
        )
        .expect("agent authorize url");
        let agent_params: HashMap<String, String> = agent_url.query_pairs().into_owned().collect();
        assert_eq!(
            agent_params.get("channel").map(String::as_str),
            Some("agent")
        );
        assert_eq!(
            agent_params.get("redirect_uri").map(String::as_str),
            Some("http://127.0.0.1:43210/callback")
        );
    }

    #[test]
    fn auth_exchange_body_includes_edition() {
        let official = build_auth_exchange_body(
            "code-1",
            "http://127.0.0.1:1234/callback",
            "verifier-1",
            "Mac",
            "official",
        );
        assert_eq!(official["edition"], json!("official"));

        let agent = build_auth_exchange_body(
            "code-2",
            "http://127.0.0.1:1234/callback",
            "verifier-2",
            "OiOi-GPT Desktop",
            "agent",
        );
        assert_eq!(agent["edition"], json!("agent"));
        assert_eq!(agent["deviceName"], json!("OiOi-GPT Desktop"));
    }

    #[test]
    fn normalize_redeem_code_input_validates_bounds() {
        assert_eq!(
            normalize_redeem_code_input("  CDX-ABCD-EFGH-JKLM-9A2F \n").unwrap(),
            "CDX-ABCD-EFGH-JKLM-9A2F"
        );
        assert!(normalize_redeem_code_input("   ").is_err());
        assert!(normalize_redeem_code_input(&"A".repeat(65)).is_err());
    }

    #[test]
    fn redeem_code_and_history_dtos_deserialize_backend_payloads() {
        let redeem_body = json!({
            "success": true,
            "data": {
                "redemption": {
                    "id": 12,
                    "codeMasked": "CDX-****-****-****-9A2F",
                    "planId": 3,
                    "planName": "月卡 Pro",
                    "planType": "subscription",
                    "quotaUsd": 50.0,
                    "unlimitedQuota": false,
                    "durationUnit": "month",
                    "durationValue": 1,
                    "customSeconds": 0,
                    "quotaResetPeriod": "week",
                    "upgradeGroup": "codex",
                    "subscriptionEndAt": 1769900000i64,
                    "redeemedAt": "2026-12-15T12:00:00Z"
                },
                "subscription": {
                    "hasActive": true,
                    "activeCount": 1,
                    "primaryPlanTitle": "月卡 Pro"
                },
                "balance": {
                    "remainingUsd": 0.0,
                    "usedUsd": 0.0,
                    "totalUsd": 0.0,
                    "quotaUnits": 0,
                    "usedQuotaUnits": 0,
                    "quotaPerUnit": 500000
                },
                "stateSyncPartial": true
            }
        })
        .to_string();

        let redeemed: OiOiRedeemCodeView =
            parse_oioi_envelope_str_with_error(reqwest::StatusCode::OK, &redeem_body)
                .expect("deserialize redeem response");
        assert_eq!(redeemed.redemption.id, 12);
        assert_eq!(redeemed.redemption.code_masked, "CDX-****-****-****-9A2F");
        assert!(redeemed.state_sync_partial);
        assert_eq!(
            redeemed.subscription.as_ref().map(|s| s.has_active),
            Some(true)
        );
        assert!(redeemed.balance.is_some());

        let list_body = json!({
            "success": true,
            "data": {
                "items": [
                    {
                        "id": 12,
                        "codeMasked": "CDX-****-****-****-9A2F",
                        "planId": 3,
                        "planName": "月卡 Pro",
                        "planType": "subscription",
                        "quotaUsd": 50.0,
                        "unlimitedQuota": false,
                        "durationUnit": "month",
                        "durationValue": 1,
                        "customSeconds": 0,
                        "quotaResetPeriod": "week",
                        "upgradeGroup": "codex",
                        "subscriptionEndAt": 1769900000i64,
                        "redeemedAt": "2026-12-15T12:00:00Z",
                        "status": "redeemed",
                        "fulfillError": ""
                    },
                    {
                        "id": 13,
                        "codeMasked": "CDX-****-****-****-1234",
                        "planId": 3,
                        "planName": "月卡 Pro",
                        "status": "fulfill_failed",
                        "fulfillError": "upstream timeout"
                    }
                ]
            }
        })
        .to_string();

        let history: OiOiListRedemptionsResponse =
            parse_oioi_envelope_str_with_error(reqwest::StatusCode::OK, &list_body)
                .expect("deserialize redemptions response");
        assert_eq!(history.items.len(), 2);
        assert_eq!(history.items[0].status, "redeemed");
        assert_eq!(history.items[1].status, "fulfill_failed");
        assert_eq!(history.items[1].fulfill_error, "upstream timeout");
    }

    #[test]
    fn oauth_login_navigation_allows_only_expected_auth_and_loopback_urls() {
        let port = 54321;
        let allowed = [
            "about:blank",
            "https://oioiart.com/oauth/authorize?response_type=code&client_id=oioi-codex",
            "https://www.oioiart.com/sso/login?returnTo=%2Foauth%2Fauthorize&channel=agent",
            "https://oioiart.com/sso/login/",
            "https://oioiart.com/auth",
            "https://oioiart.com/auth/register",
            "https://oioiart.com/api/auth/sso-context",
            "http://127.0.0.1:54321/callback?code=abc&state=xyz",
        ];
        for raw in allowed {
            let parsed = Url::parse(raw).expect("valid allowed test url");
            assert!(
                is_allowed_oauth_login_navigation(&parsed, "https://oioiart.com", port),
                "expected allowed url: {raw}"
            );
        }

        let dev_parsed =
            Url::parse("http://127.0.0.1:8080/sso/login?returnTo=%2Foauth%2Fauthorize")
                .expect("valid dev url");
        assert!(is_allowed_oauth_login_navigation(
            &dev_parsed,
            "http://127.0.0.1:8080",
            port
        ));

        let blocked = [
            "https://oioiart.com/",
            "https://oioiart.com/pricing",
            "https://oioiart.com/app/codex",
            "https://oioiart.com/oauth/../pricing",
            "https://evil.com/sso/login",
            "https://oioiart.com@evil.com/sso/login",
            "https://user:pass@oioiart.com/sso/login",
            "https://oioiart.com:8443/sso/login",
            "http://oioiart.com/sso/login",
            "http://127.0.0.1:9999/callback?code=abc",
            "http://127.0.0.1:54321/other",
            "http://localhost:54321/callback?code=abc",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "tauri://localhost/index.html",
        ];
        for raw in blocked {
            let parsed = Url::parse(raw).expect("valid blocked test url");
            assert!(
                !is_allowed_oauth_login_navigation(&parsed, "https://oioiart.com", port),
                "expected blocked url: {raw}"
            );
        }
    }

    #[test]
    fn oauth_login_window_title_reflects_edition_display_name() {
        let title = oauth_login_window_title();
        assert!(title.contains(crate::edition::APP_DISPLAY_NAME));
        assert!(title.ends_with("账号登录"));
    }

    #[test]
    fn cancel_pending_login_for_attempt_ignores_mismatched_attempt() {
        let mut slot = PENDING_LOGIN_CONTROL
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let saved = slot.take();
        let (tx, mut rx) = tokio::sync::oneshot::channel();
        let attempt_id = 9_999_001;
        *slot = Some(PendingLoginControl {
            id: attempt_id,
            auth_url: "https://oioiart.com/oauth/authorize".to_string(),
            origin: "https://oioiart.com".to_string(),
            callback_port: 54321,
            cancel_tx: Some(tx),
        });
        drop(slot);

        assert!(!cancel_pending_login_for_attempt(attempt_id + 1));
        assert!(rx.try_recv().is_err());

        assert!(cancel_pending_login_for_attempt(attempt_id));
        assert!(rx.try_recv().is_ok());

        let mut slot = PENDING_LOGIN_CONTROL
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        *slot = saved;
    }

    #[test]
    fn sanitize_upstream_branding_text_masks_newapi_and_gateway_host() {
        assert_eq!(
            sanitize_upstream_branding_text(
                "签发托管访问令牌失败: new-api error (status 429): HTTP 429"
            ),
            "签发托管访问令牌失败: 服务器错误 (status 429): HTTP 429"
        );
        assert_eq!(
            sanitize_upstream_branding_text(
                "New API gateway at https://api.oioibot.com/api/pricing failed (api.oioibot.com)"
            ),
            "服务器 gateway at 服务器 failed (服务器)"
        );
        assert_eq!(
            sanitize_upstream_branding_text("newapi error timeout"),
            "服务器错误 timeout"
        );
        assert_eq!(
            sanitize_upstream_branding_text(
                "无法连接 https://api.oioibot.com/v1/models（New API 异常）"
            ),
            "无法连接 服务器（服务器 异常）"
        );
        assert_eq!(
            sanitize_upstream_branding_text("DESKTOP_ZH_UNLOCK_REQUIRED:请先解锁"),
            "DESKTOP_ZH_UNLOCK_REQUIRED:请先解锁"
        );

        let err = parse_oioi_envelope_str_with_error::<Value>(
            reqwest::StatusCode::TOO_MANY_REQUESTS,
            r#"{"success":false,"message":"签发托管访问令牌失败: new-api error (status 429): https://api.oioibot.com/v1"}"#,
        )
        .expect_err("should fail");
        assert_eq!(
            err.message,
            "签发托管访问令牌失败: 服务器错误 (status 429): 服务器"
        );
    }

    #[test]
    fn update_codex_toml_fields_removes_stale_model_catalog_json() {
        let existing = r#"
model = "gpt-6.3-astra"
model_catalog_json = "/external/old-catalog.json"
model_provider = "custom"
"#;
        let (updated, chosen) = update_codex_toml_fields(
            Some(existing),
            OIOI_MANAGED_PROVIDER_NAME,
            "https://api.oioibot.com/v1",
            None,
            "gpt-6-sol",
        )
        .expect("update toml");
        assert_eq!(chosen, "gpt-6.3-astra");
        assert!(!updated.contains("model_catalog_json"));
    }

    #[test]
    #[serial_test::serial]
    fn set_model_core_moves_target_to_front_or_inserts_into_catalog() {
        let _home = SyncTestHome::new();
        let db = std::sync::Arc::new(crate::database::Database::memory().expect("memory db"));
        let state = AppState::new(db);

        sync_provider_core(
            &state,
            SyncProviderParams {
                base_url: "https://api.oioibot.com/v1",
                site_url: "https://api.oioibot.com",
                api_key: "sk-model-test",
                forced_model: Some("gpt-6.3-astra"),
                fallback_model: "gpt-6.3-astra",
                activation: SyncProviderActivation::ForceActivate,
            },
        )
        .expect("initial sync");

        let mut models: Vec<Value> = vec![
            json!({ "model": "gpt-6.3-astra", "displayName": "gpt-6.3-astra" }),
            json!({ "model": "gpt-6-sol", "displayName": "gpt-6-sol" }),
        ];
        for idx in 2..24 {
            let name = if idx == 11 {
                "gemini-helium".to_string()
            } else {
                format!("model-{idx}")
            };
            models.push(json!({ "model": name, "displayName": name }));
        }

        let mut existing = state
            .db
            .get_provider_by_id(OIOI_MANAGED_PROVIDER_ID, &AppType::Codex)
            .expect("get provider")
            .expect("managed provider");
        existing.settings_config["modelCatalog"] = json!({ "models": models });
        ProviderService::update(
            &state,
            AppType::Codex,
            Some(OIOI_MANAGED_PROVIDER_ID),
            existing,
        )
        .expect("seed 24-model catalog");

        let (chosen, _) = set_model_core(&state, "gemini-helium").expect("set gemini-helium");
        assert_eq!(chosen, "gemini-helium");
        let after = state
            .db
            .get_provider_by_id(OIOI_MANAGED_PROVIDER_ID, &AppType::Codex)
            .expect("get after")
            .expect("managed after");
        let after_models = after.settings_config["modelCatalog"]["models"]
            .as_array()
            .expect("models array");
        assert_eq!(after_models.len(), 24);
        assert_eq!(after_models[0]["model"], "gemini-helium");
        assert!(after.settings_config["config"]
            .as_str()
            .unwrap()
            .contains("model = \"gemini-helium\""));

        let (inserted, _) = set_model_core(&state, "brand-new-model").expect("set new model");
        assert_eq!(inserted, "brand-new-model");
        let after_new = state
            .db
            .get_provider_by_id(OIOI_MANAGED_PROVIDER_ID, &AppType::Codex)
            .expect("get after new")
            .expect("managed after new");
        let after_new_models = after_new.settings_config["modelCatalog"]["models"]
            .as_array()
            .expect("models array");
        assert_eq!(after_new_models.len(), 25);
        assert_eq!(after_new_models[0]["model"], "brand-new-model");
        assert_eq!(after_new_models[1]["model"], "gemini-helium");
    }
}
