import { invoke } from "@tauri-apps/api/core";

export interface OiOiUserSummary {
  id: number;
  username: string;
  displayName: string;
  avatar?: string | null;
  role: string;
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

export interface OiOiGroupOption {
  id: string;
  label: string;
  description?: string;
  ratio?: string;
}

export interface OiOiBootstrapView {
  origin: string;
  user: OiOiUserSummary;
  account: OiOiAccountSummary;
  balance: OiOiBalanceSummary;
  groups: OiOiGroupOption[];
  baseUrl: string;
  siteUrl: string;
  currentModel: string;
  defaultModel: string;
  models: string[];
  maskedApiKey: string;
  configReady: boolean;
}

export interface OiOiStatusView {
  origin: string;
  account: OiOiAccountSummary;
  balance: OiOiBalanceSummary;
  groups: OiOiGroupOption[];
}

export interface OiOiSwitchGroupView {
  currentGroup: string;
  groups: OiOiGroupOption[];
  defaultModel: string;
  models: string[];
}

export interface OiOiRotateKeyView {
  maskedApiKey: string;
  tokenId: number;
  group: string;
}

export interface OiOiCodexPlan {
  id: number;
  code: string;
  name: string;
  description: string;
  planType: string;
  quotaCents: number;
  quotaUsd: number;
  amountFen: number;
  amount: string;
  badge: string;
  sortOrder: number;
  enabled: boolean;
}

export interface OiOiCodexPlansView {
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
  amountFen: number;
  amount: string;
  provider: string;
  payStatus: string;
  providerTradeNo?: string | null;
  fulfillStatus: string;
  fulfillError?: string;
  paidAt?: string | null;
  fulfilledAt?: string | null;
  createdAt: string;
  balance?: OiOiBalanceSummary | null;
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
  quotaCents: number;
  quotaUsd: number;
  amountFen: number;
  amount: string;
  createdAt: string;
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

export interface OiOiEnvironmentCheckView {
  platform: string;
  arch: string;
  node: OiOiNodeStatus;
  npm: OiOiNpmStatus;
  codexCliVersion?: string | null;
  codexConfig: OiOiCodexConfigCheck;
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

  bootstrap: (): Promise<OiOiBootstrapView> => invoke("oioi_account_bootstrap"),

  status: (): Promise<OiOiStatusView> => invoke("oioi_account_status"),

  switchGroup: (group: string): Promise<OiOiSwitchGroupView> =>
    invoke("oioi_account_switch_group", { group }),

  setModel: (model: string): Promise<string> =>
    invoke("oioi_account_set_model", { model }),

  rotateKey: (): Promise<OiOiRotateKeyView> =>
    invoke("oioi_account_rotate_key"),

  logout: (): Promise<boolean> => invoke("oioi_account_logout"),

  listPlans: (): Promise<OiOiCodexPlansView> =>
    invoke("oioi_account_list_plans"),

  createOrder: (planId: number): Promise<OiOiCreateOrderView> =>
    invoke("oioi_account_create_order", { planId }),

  openPaymentUrl: (url: string): Promise<boolean> =>
    invoke("oioi_account_open_payment_url", { url }),

  getOrder: (orderNo: string): Promise<OiOiCodexOrderView> =>
    invoke("oioi_account_get_order", { orderNo }),

  listOrders: (): Promise<OiOiCodexOrderView[]> =>
    invoke("oioi_account_list_orders"),

  checkEnvironment: (): Promise<OiOiEnvironmentCheckView> =>
    invoke("oioi_account_check_environment"),

  testConnectivity: (): Promise<OiOiConnectivityCheckView> =>
    invoke("oioi_account_test_connectivity"),

  listModelPricing: (): Promise<OiOiModelPricingView> =>
    invoke("oioi_account_list_model_pricing"),
};
