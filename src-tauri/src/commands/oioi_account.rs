use tauri::{AppHandle, State};

use crate::codex_desktop_zh::OiOiDesktopLaunchResult;
use crate::oioi_account::{
    self, OiOiBootstrapView, OiOiCodexOrderView, OiOiCodexPlansView, OiOiConnectivityCheckView,
    OiOiCreateOrderView, OiOiDesktopInstallerDownloadResult, OiOiDesktopInstallerInfo,
    OiOiEnvironmentCheckView, OiOiMarkInboxReadView, OiOiModelPricingView, OiOiPortalInboxView,
    OiOiPortalInvitesView, OiOiPortalTicket, OiOiRedeemCodeView, OiOiRedemptionHistoryItem,
    OiOiSaveModelConfigRequest, OiOiSaveModelConfigView, OiOiSessionView, OiOiStatusView,
};
use crate::store::AppState;

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_get_session() -> Result<OiOiSessionView, String> {
    Ok(oioi_account::get_session_view().await)
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_login(
    app: AppHandle,
    state: State<'_, AppState>,
    origin: Option<String>,
) -> Result<OiOiBootstrapView, String> {
    oioi_account::login_and_bootstrap(&app, state.inner(), origin).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_cancel_login(app: AppHandle) -> Result<bool, String> {
    Ok(oioi_account::cancel_pending_login(&app))
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_reopen_login(app: AppHandle) -> Result<bool, String> {
    oioi_account::reopen_pending_login(&app).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_bootstrap(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<OiOiBootstrapView, String> {
    oioi_account::bootstrap_and_sync(&app, state.inner()).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_status() -> Result<OiOiStatusView, String> {
    oioi_account::fetch_status().await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_set_model(
    app: AppHandle,
    state: State<'_, AppState>,
    model: String,
) -> Result<String, String> {
    oioi_account::set_model(&app, state.inner(), model).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_fetch_models(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    oioi_account::fetch_upstream_models(state.inner()).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_save_model_config(
    app: AppHandle,
    state: State<'_, AppState>,
    request: OiOiSaveModelConfigRequest,
) -> Result<OiOiSaveModelConfigView, String> {
    oioi_account::save_model_config(&app, state.inner(), request).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_logout() -> Result<bool, String> {
    oioi_account::logout().await?;
    Ok(true)
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_list_plans() -> Result<OiOiCodexPlansView, String> {
    oioi_account::list_plans().await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_create_order(
    app: AppHandle,
    plan_id: u64,
) -> Result<OiOiCreateOrderView, String> {
    oioi_account::create_order(&app, plan_id).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_create_desktop_zh_order(
    app: AppHandle,
) -> Result<OiOiCreateOrderView, String> {
    oioi_account::create_desktop_zh_order(&app).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_open_payment_url(app: AppHandle, url: String) -> Result<bool, String> {
    oioi_account::open_payment_url(&app, url).await?;
    Ok(true)
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_get_order(order_no: String) -> Result<OiOiCodexOrderView, String> {
    oioi_account::get_order(order_no).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_list_orders() -> Result<Vec<OiOiCodexOrderView>, String> {
    oioi_account::list_orders().await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_redeem_code(code: String) -> Result<OiOiRedeemCodeView, String> {
    oioi_account::redeem_code(code).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_list_redemptions() -> Result<Vec<OiOiRedemptionHistoryItem>, String> {
    oioi_account::list_redemptions().await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_check_environment(
    state: State<'_, AppState>,
) -> Result<OiOiEnvironmentCheckView, String> {
    oioi_account::check_environment(state.inner()).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_open_desktop_app(
    force_restart: Option<bool>,
) -> Result<OiOiDesktopLaunchResult, String> {
    oioi_account::open_desktop_app(force_restart.unwrap_or(false)).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_get_desktop_zh_launch() -> Result<bool, String> {
    Ok(oioi_account::get_desktop_zh_launch())
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_set_desktop_zh_launch(enabled: bool) -> Result<bool, String> {
    oioi_account::set_desktop_zh_launch(enabled)
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_get_desktop_installer_info() -> Result<OiOiDesktopInstallerInfo, String> {
    Ok(oioi_account::get_desktop_installer_info().await)
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_download_desktop_installer(
    app: tauri::AppHandle,
) -> Result<OiOiDesktopInstallerDownloadResult, String> {
    oioi_account::download_desktop_installer(app).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_test_connectivity(
    state: State<'_, AppState>,
) -> Result<OiOiConnectivityCheckView, String> {
    oioi_account::test_connectivity(state.inner()).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_list_model_pricing(
    state: State<'_, AppState>,
) -> Result<OiOiModelPricingView, String> {
    oioi_account::list_model_pricing(state.inner()).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_get_portal_inbox() -> Result<OiOiPortalInboxView, String> {
    oioi_account::get_portal_inbox().await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_get_portal_invites() -> Result<OiOiPortalInvitesView, String> {
    oioi_account::get_portal_invites().await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_create_ticket(
    category: String,
    content: String,
) -> Result<OiOiPortalTicket, String> {
    oioi_account::create_portal_ticket(category, content).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn oioi_account_mark_portal_inbox_read() -> Result<OiOiMarkInboxReadView, String> {
    oioi_account::mark_portal_inbox_read().await
}
