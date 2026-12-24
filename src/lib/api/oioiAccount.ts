import { invoke } from "@tauri-apps/api/core";
import type { CodexCatalogModel } from "@/types";

export interface OiOiUserSummary {
  id: number;
  username: string;
  displayName: string;
  avatar?: string | null;
  role: string;
  email?: string;
  emailVerified?: boolean;
}

export interface OiOiSessionView {
  authenticated: boolean;
  origin: string;
  user?: OiOiUserSummary | null;
}

export interface OiOiAccountSummary {
  id: number;
  oioiUserId: number;
  newapiUserId: number;
  newapiUsername: string;
  currentGroup: string;
  activeTokenId: number;
  status: string;
}

export interface OiOiBalanceSummary {
  remainingUsd: number;
  usedUsd: number;
  totalUsd: number;
  quotaUnits: number;
  usedQuotaUnits: number;
  quotaPerUnit: number;
}

export interface OiOiActiveSubscriptionItem {
  id: number;
  planId: number;
  planTitle: string;
  status: string;
  unlimitedQuota: boolean;
  amountTotalUnits: number;
  amountUsedUnits: number;
  amountRemainUnits: number;
  totalUsd: number;
  usedUsd: number;
  remainingUsd: number;
  startTime: number;
  endTime: number;
  lastResetTime: number;
  nextResetTime: number;
  durationUnit?: string;
  durationValue?: number;
  quotaResetPeriod?: string;
  quotaResetCustomSeconds?: number;
  displayTotalQuotaCents?: number;
  displayTotalQuotaUsd?: number;
  weeklyQuotaReset?: boolean | null;
  weeklyQuotaCents?: number;
  weeklyQuotaUsd?: number;
  upgradeGroup?: string;
  allowWalletOverflow: boolean;
}

export interface OiOiSubscriptionSummary {
  hasActive: boolean;
  activeCount: number;
  unavailable?: boolean;
  error?: string;
  billingPreference: string;
  unlimitedQuota: boolean;
  totalUsd: number;
  usedUsd: number;
  remainingUsd: number;
  totalQuotaUnits: number;
  usedQuotaUnits: number;
  remainQuotaUnits: number;
  quotaPerUnit: number;
  primaryPlanTitle?: string;
  primaryEndTime?: number;
  nextResetTime?: number;
  activeSubscriptions: OiOiActiveSubscriptionItem[];
}

export interface OiOiGroupOption {
  id: string;
  label: string;
  description?: string;
  ratio?: string;
}

export const DESKTOP_ZH_UNLOCK_REQUIRED_PREFIX = "DESKTOP_ZH_UNLOCK_REQUIRED:";

export interface OiOiDesktopZhEntitlement {
  featureCode: string;
  paywallEnabled: boolean;
  unlocked: boolean;
  unlockedAt?: string | null;
  source?: string;
  priceFen: number;
  price: string;
  paymentAvailable: boolean;
  paymentUnavailableReason?: string;
}

export interface OiOiBootstrapView {
  origin: string;
  user: OiOiUserSummary;
  account: OiOiAccountSummary;
  balance: OiOiBalanceSummary;
  subscription?: OiOiSubscriptionSummary | null;
  groups: OiOiGroupOption[];
  unreadPortalCount?: number;
  desktopZhEntitlement?: OiOiDesktopZhEntitlement | null;
  baseUrl: string;
  siteUrl: string;
  currentModel: string;
  defaultModel: string;
  models: string[];
  maskedApiKey: string;
  configReady: boolean;
  syncedToLive?: boolean;
}

export interface OiOiStatusView {
  origin: string;
  account: OiOiAccountSummary;
  balance: OiOiBalanceSummary;
  subscription?: OiOiSubscriptionSummary | null;
  groups: OiOiGroupOption[];
  unreadPortalCount?: number;
  desktopZhEntitlement?: OiOiDesktopZhEntitlement | null;
}

export interface OiOiSaveModelConfigRequest {
  defaultModel: string;
  catalogModels?: CodexCatalogModel[] | null;
  enableRouting?: boolean;
  exitRouting?: boolean;
  preserveActiveProvider?: boolean;
}

export interface OiOiSaveModelConfigView {
  currentModel: string;
  catalogModels: string[];
  mode: string;
  routingAutoEnabled: boolean;
  routingExited: boolean;
  routingError?: string | null;
  catalogChanged: boolean;
}

export interface OiOiCodexPlanCategory {
  id: number;
  code: string;
  name: string;
  badge: string;
  sortOrder: number;
}

export interface OiOiCodexPlan {
  id: number;
  code: string;
  name: string;
  description: string;
  planType: string;
  categoryId?: number;
  categoryCode?: string;
  categoryName?: string;
  quotaCents: number;
  quotaUsd: number;
  amountFen: number;
  amount: string;
  badge: string;
  sortOrder: number;
  enabled: boolean;
  newapiPlanId: number;
  unlimitedQuota: boolean;
  totalQuotaUnits: number;
  displayTotalQuotaCents?: number;
  displayTotalQuotaUsd?: number;
  weeklyQuotaReset?: boolean;
  weeklyQuotaCents?: number;
  weeklyQuotaUsd?: number;
  durationUnit?: string;
  durationValue?: number;
  customSeconds?: number;
  quotaResetPeriod?: string;
  quotaResetCustomSeconds?: number;
  upgradeGroup?: string;
  downgradeGroup?: string;
  allowWalletOverflow?: boolean;
  maxPurchasePerUser?: number;
}

export interface OiOiCodexPlansView {
  categories?: OiOiCodexPlanCategory[];
  items: OiOiCodexPlan[];
  currency: string;
  paymentAvailable: boolean;
  paymentUnavailableReason: string;
}

export interface OiOiCodexOrderView {
  orderNo: string;
  planId: number;
  planCode: string;
  planName: string;
  planType: string;
  quotaCents: number;
  quotaUsd: number;
  quotaUnits: number;
  unlimitedQuota?: boolean;
  amountFen: number;
  amount: string;
  newapiPlanId?: number;
  newapiSubscriptionId?: number;
  durationUnit?: string;
  durationValue?: number;
  customSeconds?: number;
  quotaResetPeriod?: string;
  quotaResetCustomSeconds?: number;
  displayTotalQuotaCents?: number;
  displayTotalQuotaUsd?: number;
  weeklyQuotaReset?: boolean | null;
  weeklyQuotaCents?: number;
  weeklyQuotaUsd?: number;
  upgradeGroup?: string;
  subscriptionEndAt?: number;
  provider: string;
  payStatus: string;
  providerTradeNo?: string | null;
  fulfillStatus: string;
  fulfillError?: string;
  paidAt?: string | null;
  fulfilledAt?: string | null;
  createdAt: string;
  balance?: OiOiBalanceSummary | null;
  subscription?: OiOiSubscriptionSummary | null;
  desktopZhEntitlement?: OiOiDesktopZhEntitlement | null;
}

export interface OiOiCreateOrderView {
  orderNo: string;
  paymentUrl: string;
  payStatus: string;
  fulfillStatus: string;
  planId: number;
  planCode: string;
  planName: string;
  planType: string;
  newapiPlanId?: number;
  quotaCents: number;
  quotaUsd: number;
  unlimitedQuota?: boolean;
  durationUnit?: string;
  durationValue?: number;
  customSeconds?: number;
  quotaResetPeriod?: string;
  quotaResetCustomSeconds?: number;
  displayTotalQuotaCents?: number;
  displayTotalQuotaUsd?: number;
  weeklyQuotaReset?: boolean | null;
  weeklyQuotaCents?: number;
  weeklyQuotaUsd?: number;
  upgradeGroup?: string;
  amountFen: number;
  amount: string;
  createdAt: string;
}

export interface OiOiRedemptionSummary {
  id: number;
  codeMasked: string;
  planId: number;
  planName: string;
  planType: string;
  quotaUsd: number;
  unlimitedQuota: boolean;
  durationUnit?: string;
  durationValue?: number;
  customSeconds?: number;
  quotaResetPeriod?: string;
  upgradeGroup?: string;
  subscriptionEndAt: number;
  redeemedAt: string;
  status: string;
  fulfillError?: string;
}

export type OiOiRedemptionHistoryItem = OiOiRedemptionSummary;

export interface OiOiRedeemCodeView {
  redemption: OiOiRedemptionSummary;
  subscription?: OiOiSubscriptionSummary | null;
  balance?: OiOiBalanceSummary | null;
  stateSyncPartial?: boolean;
}

export interface OiOiNodeStatus {
  installed: boolean;
  version?: string | null;
  major?: number | null;
  meetsMinimum: boolean;
  path?: string | null;
  error?: string | null;
}

export interface OiOiNpmStatus {
  installed: boolean;
  version?: string | null;
  path?: string | null;
  error?: string | null;
}

export interface OiOiCodexConfigCheck {
  configTomlExists: boolean;
  configTomlValid: boolean;
  authJsonExists: boolean;
  hasApiKey: boolean;
  maskedApiKey: string;
  baseUrl?: string | null;
  model?: string | null;
  isOioiManagedActive: boolean;
  configPath: string;
  authPath: string;
  error?: string | null;
}

export interface OiOiDesktopAppStatus {
  installed: boolean;
  supported: boolean;
  appName?: string | null;
  version?: string | null;
  bundleId?: string | null;
  path?: string | null;
  hasBundledCodex: boolean;
  launchTarget?: string | null;
  error?: string | null;
}

export type OiOiDesktopLaunchOutcome =
  | "launchedNormal"
  | "launchedZhVerified"
  | "launchedZhPending"
  | "reusedZhSession"
  | "alreadyRunningNeedsRestart";

export interface OiOiDesktopLaunchResult {
  appName: string;
  outcome: OiOiDesktopLaunchOutcome;
  zhEnabled: boolean;
  localeConfirmed: boolean;
  cjkControlCount: number;
  detail?: string | null;
}

export const DESKTOP_APP_NOT_INSTALLED_PREFIX = "DESKTOP_APP_NOT_INSTALLED:";
export const DESKTOP_INSTALLER_PROGRESS_EVENT =
  "oioi-desktop-installer-progress";

export interface OiOiDesktopInstallerInfo {
  available: boolean;
  platformKey?: string | null;
  version?: string | null;
  filename?: string | null;
  downloadUrl?: string | null;
  size?: number | null;
  sha256?: string | null;
  updatedAt?: string | null;
  fallbackUrl: string;
  source: string;
}

export interface OiOiDesktopInstallerProgressEvent {
  stage:
    | "fetching_manifest"
    | "downloading"
    | "verifying"
    | "opening"
    | "ready"
    | "error"
    | string;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  version?: string | null;
  filePath?: string | null;
  message?: string | null;
}

export interface OiOiDesktopInstallerDownloadResult {
  filePath: string;
  version: string;
  filename: string;
  sha256: string;
  size: number;
  reusedExisting: boolean;
  opened: boolean;
}

export interface OiOiEnvironmentCheckView {
  platform: string;
  arch: string;
  node: OiOiNodeStatus;
  npm: OiOiNpmStatus;
  codexCliVersion?: string | null;
  codexConfig: OiOiCodexConfigCheck;
  desktopApp?: OiOiDesktopAppStatus;
}

export interface OiOiConnectivityProbe {
  ok: boolean;
  statusCode?: number | null;
  latencyMs: number;
  target: string;
  detail: string;
}

export interface OiOiConnectivityCheckView {
  oioiService: OiOiConnectivityProbe;
  newapiGateway: OiOiConnectivityProbe;
  modelCount: number;
  remainingUsd?: number | null;
  hasActiveSubscription?: boolean | null;
  subscriptionSummary?: string | null;
}

export interface OiOiPricingVendor {
  id: number;
  name: string;
  icon: string;
}

export interface OiOiPricingEndpoint {
  path: string;
  method: string;
}

export interface OiOiPricingModelItem {
  modelName: string;
  description: string;
  icon: string;
  vendorId?: number | null;
  quotaType: number;
  modelRatio: number;
  modelPrice: number;
  completionRatio: number;
  ownerBy: string;
  enableGroups: string[];
  supportedEndpointTypes: string[];
  billingMode?: string | null;
  billingExpr?: string | null;
  tags: string[];
}

export interface OiOiModelPricingView {
  siteUrl: string;
  pricingUrl: string;
  fetchedAt: number;
  quotaPerUnit: number;
  usdExchangeRate: number;
  quotaDisplayType: string;
  currentModel?: string | null;
  managedProviderReady: boolean;
  autoGroups: string[];
  groupRatio: Record<string, number>;
  usableGroup: Record<string, string>;
  vendors: OiOiPricingVendor[];
  supportedEndpoint: Record<string, OiOiPricingEndpoint>;
  recommendedOrder: string[];
  requestOrder: string[];
  tokenOrder: string[];
  models: OiOiPricingModelItem[];
}

export type OiOiPortalTicketCategory =
  | "agent"
  | "billing"
  | "api"
  | "canvas"
  | "other";

export const EMAIL_VERIFICATION_REQUIRED_PREFIX =
  "EMAIL_VERIFICATION_REQUIRED:";
export const OIOI_LOGIN_CANCELLED_CODE = "OIOI_LOGIN_CANCELLED";

export interface OiOiPortalTicket {
  id: number;
  ticketNo: string;
  claimNo?: string;
  category: string;
  content: string;
  status: string;
  adminReply?: string;
  repliedAt?: string | null;
  userUnread: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface OiOiPortalBroadcast {
  id: number;
  title: string;
  content: string;
  unread: boolean;
  createdAt: string;
}

export interface OiOiPortalInboxView {
  origin: string;
  unreadCount: number;
  email: string;
  emailVerified: boolean;
  tickets: OiOiPortalTicket[];
  broadcasts: OiOiPortalBroadcast[];
}

export type OiOiPortalInviteRecordKind =
  | "register"
  | "recharge"
  | "codex_subscription"
  | (string & {});

export interface OiOiPortalInviteRecord {
  kind: OiOiPortalInviteRecordKind;
  username: string;
  planName?: string | null;
  rechargeFen: number;
  rebateFen: number;
  rateBps: number;
  createdAt: string;
}

export interface OiOiPortalInvitesView {
  origin: string;
  inviteCode: string;
  inviteUrl: string;
  commissionRateBps: number;
  commissionRechargeLimit: number;
  inviteeCount: number;
  rebateBalanceFen: number;
  totalEarnedFen: number;
  cashPayoutRatioBps: number;
  cashPayoutPreviewFen: number;
  records: OiOiPortalInviteRecord[];
}

export interface OiOiMarkInboxReadView {
  unreadCount: number;
}

export const OIOI_ORIGIN_PRESETS: readonly { label: string; value: string }[] =
  import.meta.env.DEV
    ? [
        { label: "正式站 (oioiart.com)", value: "https://oioiart.com" },
        { label: "测试站 (www.oioiai.net)", value: "https://www.oioiai.net" },
      ]
    : [{ label: "正式站 (oioiart.com)", value: "https://oioiart.com" }];

export const oioiAccountApi = {
  getSession: (): Promise<OiOiSessionView> =>
    invoke("oioi_account_get_session"),

  login: (origin?: string): Promise<OiOiBootstrapView> =>
    invoke("oioi_account_login", { origin: origin?.trim() || null }),

  cancelLogin: (): Promise<boolean> => invoke("oioi_account_cancel_login"),

  reopenLogin: (): Promise<boolean> => invoke("oioi_account_reopen_login"),

  bootstrap: (): Promise<OiOiBootstrapView> => invoke("oioi_account_bootstrap"),

  status: (): Promise<OiOiStatusView> => invoke("oioi_account_status"),

  setModel: (model: string): Promise<string> =>
    invoke("oioi_account_set_model", { model }),

  fetchModels: (): Promise<string[]> => invoke("oioi_account_fetch_models"),

  saveModelConfig: (
    request: OiOiSaveModelConfigRequest,
  ): Promise<OiOiSaveModelConfigView> =>
    invoke("oioi_account_save_model_config", { request }),

  logout: (): Promise<boolean> => invoke("oioi_account_logout"),

  listPlans: (): Promise<OiOiCodexPlansView> =>
    invoke("oioi_account_list_plans"),

  createOrder: (planId: number): Promise<OiOiCreateOrderView> =>
    invoke("oioi_account_create_order", { planId }),

  createDesktopZhOrder: (): Promise<OiOiCreateOrderView> =>
    invoke("oioi_account_create_desktop_zh_order"),

  openPaymentUrl: (url: string): Promise<boolean> =>
    invoke("oioi_account_open_payment_url", { url }),

  getOrder: (orderNo: string): Promise<OiOiCodexOrderView> =>
    invoke("oioi_account_get_order", { orderNo }),

  listOrders: (): Promise<OiOiCodexOrderView[]> =>
    invoke("oioi_account_list_orders"),

  redeemCode: (code: string): Promise<OiOiRedeemCodeView> =>
    invoke("oioi_account_redeem_code", { code }),

  listRedemptions: (): Promise<OiOiRedemptionHistoryItem[]> =>
    invoke("oioi_account_list_redemptions"),

  checkEnvironment: (): Promise<OiOiEnvironmentCheckView> =>
    invoke("oioi_account_check_environment"),

  openDesktopApp: (options?: {
    forceRestart?: boolean;
  }): Promise<OiOiDesktopLaunchResult> =>
    invoke("oioi_account_open_desktop_app", {
      forceRestart: options?.forceRestart ?? false,
    }),

  getDesktopZhLaunch: (): Promise<boolean> =>
    invoke("oioi_account_get_desktop_zh_launch"),

  setDesktopZhLaunch: (enabled: boolean): Promise<boolean> =>
    invoke("oioi_account_set_desktop_zh_launch", { enabled }),

  getDesktopInstallerInfo: (): Promise<OiOiDesktopInstallerInfo> =>
    invoke("oioi_account_get_desktop_installer_info"),

  downloadDesktopInstaller: (): Promise<OiOiDesktopInstallerDownloadResult> =>
    invoke("oioi_account_download_desktop_installer"),

  testConnectivity: (): Promise<OiOiConnectivityCheckView> =>
    invoke("oioi_account_test_connectivity"),

  listModelPricing: (): Promise<OiOiModelPricingView> =>
    invoke("oioi_account_list_model_pricing"),

  getPortalInbox: (): Promise<OiOiPortalInboxView> =>
    invoke("oioi_account_get_portal_inbox"),

  getPortalInvites: (): Promise<OiOiPortalInvitesView> =>
    invoke("oioi_account_get_portal_invites"),

  createTicket: (
    category: OiOiPortalTicketCategory,
    content: string,
  ): Promise<OiOiPortalTicket> =>
    invoke("oioi_account_create_ticket", { category, content }),

  markPortalInboxRead: (): Promise<OiOiMarkInboxReadView> =>
    invoke("oioi_account_mark_portal_inbox_read"),
};
