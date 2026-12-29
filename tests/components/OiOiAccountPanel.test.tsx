import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  COUNTDOWN_TICK_INTERVAL_MS,
  OiOiAccountPanel,
  QUICK_GUIDE_SEEN_STORAGE_KEY,
  QUOTA_AUTO_REFRESH_INTERVAL_MS,
} from "@/components/oioi/OiOiAccountPanel";
import { QUOTA_WATER_RISE_DURATION_MS } from "@/components/oioi/OiOiQuotaWaterLayer";
import { clearOiOiModelSyncContext } from "@/components/oioi/oioiModelPlazaSync";
import {
  OIOI_ACCOUNT_PANEL_CACHE_STORAGE_KEY,
  clearOiOiAccountPanelSnapshot,
  resetMemoryOiOiAccountPanelSnapshotForTest,
} from "@/components/oioi/oioiAccountPanelCache";
import {
  dismissCodexRestartReminder,
  getCodexRestartReminder,
} from "@/utils/codexRestartReminder";
import type {
  OiOiActiveSubscriptionItem,
  OiOiBootstrapView,
  OiOiCodexPlansView,
  OiOiCreateOrderView,
  OiOiDesktopLaunchResult,
  OiOiModelPricingView,
  OiOiSaveModelConfigRequest,
  OiOiSaveModelConfigView,
  OiOiSessionView,
  OiOiStatusView,
} from "@/lib/api/oioiAccount";
import type { BuiltinSkillInfo, InstalledSkill } from "@/lib/api/skills";
import type { Provider } from "@/types";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn<() => Promise<OiOiSessionView>>(),
  login: vi.fn<() => Promise<OiOiBootstrapView>>(),
  bootstrap: vi.fn<() => Promise<OiOiBootstrapView>>(),
  status: vi.fn<() => Promise<OiOiStatusView>>(),
  listPlans: vi.fn<() => Promise<OiOiCodexPlansView>>(),
  listModelPricing: vi.fn<() => Promise<OiOiModelPricingView>>(),
  setModel: vi.fn<(model: string) => Promise<string>>(),
  saveModelConfig:
    vi.fn<
      (request: OiOiSaveModelConfigRequest) => Promise<OiOiSaveModelConfigView>
    >(),
  getAllProviders: vi.fn<(app: string) => Promise<Record<string, Provider>>>(),
  getAppMode:
    vi.fn<(app: string) => Promise<{ mode: "direct" | "route" | "stack" }>>(),
  createDesktopZhOrder: vi.fn<() => Promise<OiOiCreateOrderView>>(),
  getDesktopZhLaunch: vi.fn<() => Promise<boolean>>(),
  setDesktopZhLaunch: vi.fn<(enabled: boolean) => Promise<boolean>>(),
  getBuiltin: vi.fn<() => Promise<BuiltinSkillInfo[]>>(),
  installBuiltin:
    vi.fn<(id: string, currentApp: string) => Promise<InstalledSkill>>(),
  toggleApp:
    vi.fn<(id: string, app: string, enabled: boolean) => Promise<boolean>>(),
  toggleMcpApp:
    vi.fn<(serverId: string, app: string, enabled: boolean) => Promise<void>>(),
  openDesktopApp:
    vi.fn<
      (options?: { forceRestart?: boolean }) => Promise<OiOiDesktopLaunchResult>
    >(),
  copyText: vi.fn<(text: string) => Promise<void>>(),
  openExternal: vi.fn<(url: string) => Promise<void>>(),
  toastSuccess: vi.fn<(msg: string) => void>(),
  toastError: vi.fn<(msg: string) => void>(),
  toastInfo: vi.fn<(msg: string) => void>(),
  launchCelebrationFireworks: vi.fn<(variant?: string) => void>(),
}));

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) => {
        if (options && "id" in options) return `${key}:${options.id}`;
        if (options && "app" in options) return `${key}:${options.app}`;
        if (options && "value" in options) return `${key}:${options.value}`;
        if (options && "count" in options) return `${key}:${options.count}`;
        if (options && "price" in options) return `${key}:${options.price}`;
        if (options && "plan" in options) {
          return options.count
            ? `${key}:${options.count}:${options.plan}`
            : `${key}:${options.plan}`;
        }
        return key;
      },
      i18n: {
        language: "zh",
        resolvedLanguage: "zh",
      },
    }),
  };
});

vi.mock("@/lib/api/oioiAccount", () => ({
  DESKTOP_APP_NOT_INSTALLED_PREFIX: "DESKTOP_APP_NOT_INSTALLED:",
  DESKTOP_ZH_UNLOCK_REQUIRED_PREFIX: "DESKTOP_ZH_UNLOCK_REQUIRED:",
  OIOI_ORIGIN_PRESETS: [{ label: "prod", value: "https://oioiart.com" }],
  oioiAccountApi: {
    getSession: mocks.getSession,
    bootstrap: mocks.bootstrap,
    status: mocks.status,
    listPlans: mocks.listPlans,
    listModelPricing: mocks.listModelPricing,
    createDesktopZhOrder: mocks.createDesktopZhOrder,
    login: mocks.login,
    logout: vi.fn(),
    setModel: mocks.setModel,
    fetchModels: vi.fn(),
    saveModelConfig: mocks.saveModelConfig,
    openDesktopApp: mocks.openDesktopApp,
    getDesktopZhLaunch: mocks.getDesktopZhLaunch,
    setDesktopZhLaunch: mocks.setDesktopZhLaunch,
  },
}));

vi.mock("@/lib/api/providers", () => ({
  providersApi: {
    getAll: mocks.getAllProviders,
  },
}));

vi.mock("@/lib/api/proxy", () => ({
  proxyApi: {
    getAppMode: mocks.getAppMode,
  },
}));

vi.mock("@/lib/modelsDev", () => ({
  fetchModelsDev: vi.fn(async () => ({})),
  normalizeModelsDevModelId: (id: string) =>
    id.slice(id.lastIndexOf("/") + 1).toLowerCase(),
}));

vi.mock("@/lib/clipboard", () => ({
  copyText: mocks.copyText,
}));

vi.mock("@/lib/api", () => ({
  settingsApi: {
    openExternal: mocks.openExternal,
  },
}));

vi.mock("@/lib/api/skills", () => ({
  skillsApi: {
    getBuiltin: mocks.getBuiltin,
    installBuiltin: mocks.installBuiltin,
    toggleApp: mocks.toggleApp,
  },
}));

vi.mock("@/lib/api/mcp", () => ({
  mcpApi: {
    toggleApp: mocks.toggleMcpApp,
  },
}));

vi.mock("@/lib/toast", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    info: mocks.toastInfo,
  },
}));

vi.mock("@/utils/celebrationFireworks", () => ({
  launchCelebrationFireworks: mocks.launchCelebrationFireworks,
}));

vi.mock("@/components/ConfirmDialog", () => ({
  ConfirmDialog: ({
    isOpen,
    title,
    message,
    confirmText,
    cancelText,
    onConfirm,
    onCancel,
  }: {
    isOpen: boolean;
    title: string;
    message: string;
    confirmText?: string;
    cancelText?: string;
    onConfirm: (checked: boolean) => void;
    onCancel: () => void;
  }) =>
    isOpen ? (
      <div data-testid="confirm-dialog">
        <span>{title}</span>
        <span>{message}</span>
        <button type="button" onClick={() => onConfirm(false)}>
          {confirmText || "confirm"}
        </button>
        <button type="button" onClick={onCancel}>
          {cancelText || "cancel"}
        </button>
      </div>
    ) : null,
}));

vi.mock("@/components/oioi/OiOiTopUpDialog", () => ({
  OiOiTopUpDialog: ({
    open,
    onSubscriptionUpdated,
  }: {
    open: boolean;
    onSubscriptionUpdated?: (
      subscription?: OiOiBootstrapView["subscription"],
      balance?: OiOiBootstrapView["balance"],
    ) => void;
  }) =>
    open ? (
      <div data-testid="oioi-topup-dialog">
        <button
          type="button"
          onClick={() => {
            const nowSec = Math.floor(Date.now() / 1000);
            onSubscriptionUpdated?.({
              hasActive: true,
              activeCount: 1,
              billingPreference: "subscription",
              unlimitedQuota: false,
              totalUsd: 50,
              usedUsd: 0,
              remainingUsd: 50,
              totalQuotaUnits: 25_000_000,
              usedQuotaUnits: 0,
              remainQuotaUnits: 25_000_000,
              quotaPerUnit: 500000,
              primaryPlanTitle: "站内新购月卡",
              primaryEndTime: nowSec + 30 * 86400,
              activeSubscriptions: [
                {
                  id: 999,
                  planId: 20,
                  planTitle: "站内新购月卡",
                  status: "active",
                  startTime: nowSec,
                  endTime: nowSec + 30 * 86400,
                  totalUsd: 50,
                  usedUsd: 0,
                  remainingUsd: 50,
                  unlimitedQuota: false,
                  amountTotalUnits: 25_000_000,
                  amountUsedUnits: 0,
                  amountRemainUnits: 25_000_000,
                  lastResetTime: 0,
                  nextResetTime: 0,
                  durationUnit: "month",
                  durationValue: 1,
                  quotaResetPeriod: "never",
                  allowWalletOverflow: false,
                },
              ],
              inactiveSubscriptions: [],
            });
          }}
        >
          mock-sub-updated
        </button>
      </div>
    ) : null,
}));

vi.mock("@/components/oioi/OiOiEnvCheckDialog", () => ({
  OiOiEnvCheckDialog: () => null,
}));

vi.mock("@/components/oioi/OiOiCodexTutorialDialog", () => ({
  OiOiCodexTutorialDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="oioi-codex-tutorial-dialog" /> : null,
}));

vi.mock("@/components/oioi/OiOiModelConfigDialog", () => ({
  OiOiModelConfigDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="oioi-model-config-dialog" /> : null,
}));

vi.mock("@/components/oioi/OiOiDesktopZhUnlockDialog", async () => {
  const actual = await vi.importActual<
    typeof import("@/components/oioi/OiOiDesktopZhUnlockDialog")
  >("@/components/oioi/OiOiDesktopZhUnlockDialog");
  return {
    formatCompactYuan: actual.formatCompactYuan,
    OiOiDesktopZhUnlockDialog: ({
      open,
      onOpenChange,
      onUnlocked,
    }: {
      open: boolean;
      onOpenChange: (open: boolean) => void;
      onUnlocked: (next?: {
        featureCode: string;
        paywallEnabled: boolean;
        unlocked: boolean;
        priceFen: number;
        price: string;
        paymentAvailable: boolean;
        source?: string;
      }) => void | Promise<void>;
    }) =>
      open ? (
        <div data-testid="desktop-zh-unlock-dialog">
          <button
            type="button"
            onClick={() => {
              void Promise.resolve(
                onUnlocked({
                  featureCode: "desktop_zh_launch",
                  paywallEnabled: true,
                  unlocked: true,
                  priceFen: 500,
                  price: "5.00",
                  paymentAvailable: true,
                  source: "purchase",
                }),
              ).finally(() => onOpenChange(false));
            }}
          >
            mock-complete-zh-unlock
          </button>
        </div>
      ) : null,
  };
});

function makeBootstrap(
  overrides: Partial<OiOiBootstrapView> = {},
): OiOiBootstrapView {
  return {
    origin: "https://oioiart.com",
    user: {
      id: 1,
      username: "admin",
      displayName: "管理员",
      role: "admin",
    },
    account: {
      id: 10,
      oioiUserId: 1,
      newapiUserId: 123,
      newapiUsername: "cdx_u7",
      currentGroup: "auto",
      activeTokenId: 88,
      status: "active",
    },
    balance: {
      remainingUsd: 0,
      usedUsd: 0,
      totalUsd: 0,
      quotaUnits: 0,
      usedQuotaUnits: 0,
      quotaPerUnit: 500000,
    },
    subscription: {
      hasActive: true,
      activeCount: 1,
      billingPreference: "subscription",
      unlimitedQuota: false,
      totalUsd: 300,
      usedUsd: 0.36,
      remainingUsd: 299.64,
      totalQuotaUnits: 150000000,
      usedQuotaUnits: 180000,
      remainQuotaUnits: 149820000,
      quotaPerUnit: 500000,
      primaryPlanTitle: "季卡",
      primaryEndTime: 1893456000,
      nextResetTime: 1800000000,
      activeSubscriptions: [],
    },
    groups: [{ id: "auto", label: "auto · autox" }],
    unreadPortalCount: 0,
    baseUrl: "https://api.oioibot.com/v1",
    siteUrl: "https://api.oioibot.com",
    currentModel: "gpt-6-sol",
    defaultModel: "gpt-6-sol",
    models: ["gpt-6-sol"],
    maskedApiKey: "sk-***",
    configReady: true,
    ...overrides,
  };
}

function makeBuiltinImageSkill(
  overrides: Partial<BuiltinSkillInfo> = {},
): BuiltinSkillInfo {
  return {
    id: "builtin:chatgpt-image",
    name: "chatgpt-image",
    description: "Generate images",
    directory: "chatgpt-image",
    version: "1.1.0",
    model: "chatgpt-image",
    defaultModel: "chatgpt-image",
    contentHash: "hash-1",
    installed: true,
    installedId: "builtin:chatgpt-image",
    enabledInCodex: true,
    updateAvailable: false,
    ...overrides,
  };
}

function makeStatus(overrides: Partial<OiOiStatusView> = {}): OiOiStatusView {
  const base = makeBootstrap();
  return {
    origin: base.origin,
    account: {
      ...base.account,
      // 模拟 /api/codex/status 不返回 oioiUserId / newapiUserId（Rust #[serde(default)] 为 0）
      oioiUserId: 0,
      newapiUserId: 0,
    },
    balance: base.balance,
    subscription: {
      ...base.subscription!,
      remainingUsd: 295,
      usedUsd: 5,
    },
    groups: base.groups,
    unreadPortalCount: 0,
    ...overrides,
  };
}

async function flushTimers(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("OiOiAccountPanel", () => {
  let visibilityState: DocumentVisibilityState = "visible";

  beforeEach(() => {
    vi.useFakeTimers();
    clearOiOiModelSyncContext();
    clearOiOiAccountPanelSnapshot();
    dismissCodexRestartReminder();
    window.sessionStorage.clear();
    window.localStorage.clear();
    visibilityState = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibilityState,
    });
    window.localStorage.setItem(QUICK_GUIDE_SEEN_STORAGE_KEY, "1");

    mocks.getSession.mockResolvedValue({
      authenticated: true,
      origin: "https://oioiart.com",
      user: {
        id: 1,
        username: "admin",
        displayName: "管理员",
        role: "admin",
      },
    });
    mocks.login.mockResolvedValue(makeBootstrap());
    mocks.bootstrap.mockResolvedValue(makeBootstrap());
    mocks.setModel.mockImplementation(async (model: string) => model);
    mocks.status.mockResolvedValue(makeStatus());
    mocks.listPlans.mockResolvedValue({
      items: [],
      currency: "CNY",
      paymentAvailable: true,
      paymentUnavailableReason: "",
    });
    mocks.getAllProviders.mockResolvedValue({});
    mocks.getAppMode.mockResolvedValue({ mode: "direct" });
    mocks.listModelPricing.mockResolvedValue({
      siteUrl: "https://api.oioibot.com",
      pricingUrl: "https://api.oioibot.com/pricing",
      fetchedAt: 1700000000,
      quotaPerUnit: 500000,
      usdExchangeRate: 1,
      quotaDisplayType: "USD",
      currentModel: "gpt-6-sol",
      managedProviderReady: true,
      autoGroups: ["default"],
      groupRatio: { default: 1 },
      usableGroup: { default: "默认" },
      vendors: [],
      supportedEndpoint: {},
      recommendedOrder: [],
      requestOrder: [],
      tokenOrder: [],
      models: [],
    });
    mocks.saveModelConfig.mockImplementation(async (req) => ({
      currentModel: req.defaultModel,
      catalogModels: (req.catalogModels ?? []).map((m) => m.model),
      mode: "direct",
      routingAutoEnabled: false,
      routingExited: false,
      routingError: null,
      catalogChanged: true,
    }));
    mocks.getDesktopZhLaunch.mockResolvedValue(false);
    mocks.setDesktopZhLaunch.mockResolvedValue(true);
    mocks.getBuiltin.mockResolvedValue([makeBuiltinImageSkill()]);
    mocks.installBuiltin.mockResolvedValue({
      id: "builtin:chatgpt-image",
      name: "chatgpt-image",
      directory: "chatgpt-image",
      apps: {
        claude: false,
        codex: true,
        gemini: false,
        opencode: false,
        openclaw: false,
        hermes: false,
        pi: false,
      },
      installedAt: 1700000000,
      updatedAt: 1700000000,
    });
    mocks.toggleApp.mockResolvedValue(true);
    mocks.toggleMcpApp.mockResolvedValue(undefined);
    mocks.openDesktopApp.mockResolvedValue({
      appName: "ChatGPT",
      outcome: "launchedNormal",
      zhEnabled: false,
      localeConfirmed: false,
      cjkControlCount: 0,
    });
    mocks.copyText.mockResolvedValue(undefined);
    mocks.openExternal.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    clearOiOiModelSyncContext();
    clearOiOiAccountPanelSnapshot();
    dismissCodexRestartReminder();
    window.sessionStorage.clear();
    window.localStorage.clear();
    visibilityState = "visible";
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("displays OiOi user ID and managed username separately with independent copy actions", async () => {
    const base = makeBootstrap();
    mocks.getSession.mockResolvedValue({
      authenticated: true,
      origin: "https://oioiart.com",
      user: {
        id: 69,
        username: "friend69",
        displayName: "好友69",
        role: "user",
      },
    });
    mocks.bootstrap.mockResolvedValue(
      makeBootstrap({
        user: {
          id: 69,
          username: "friend69",
          displayName: "好友69",
          role: "user",
        },
        account: {
          ...base.account,
          oioiUserId: 69,
          newapiUserId: 123,
          newapiUsername: "cdx_u69",
        },
      }),
    );

    render(<OiOiAccountPanel />);
    await flushTimers();

    const userIdButton = screen.getByRole("button", {
      name: /oioiAccount\.userIdLabel:69/,
    });
    expect(userIdButton).not.toHaveTextContent("123");
    expect(userIdButton).not.toHaveTextContent("cdx_u69");

    const managedUsernameButton = screen.getByRole("button", {
      name: "cdx_u69",
    });
    expect(managedUsernameButton).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(userIdButton);
      await Promise.resolve();
    });

    expect(mocks.copyText).toHaveBeenCalledWith("69");
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "oioiAccount.userIdCopied:69",
    );

    await act(async () => {
      fireEvent.click(managedUsernameButton);
      await Promise.resolve();
    });

    expect(mocks.copyText).toHaveBeenCalledWith("cdx_u69");
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "oioiAccount.managedUsernameCopied:cdx_u69",
    );
  });

  it("auto-refreshes quota every 5 minutes silently while preserving oioiUserId", async () => {
    const base = makeBootstrap();
    mocks.getSession.mockResolvedValue({
      authenticated: true,
      origin: "https://oioiart.com",
      user: {
        id: 0,
        username: "admin",
        displayName: "管理员",
        role: "admin",
      },
    });
    mocks.bootstrap.mockResolvedValue(
      makeBootstrap({
        user: {
          id: 0,
          username: "admin",
          displayName: "管理员",
          role: "admin",
        },
        account: {
          ...base.account,
          oioiUserId: 69,
          newapiUserId: 123,
          newapiUsername: "cdx_u69",
        },
      }),
    );
    mocks.status.mockResolvedValue(
      makeStatus({
        account: {
          ...base.account,
          oioiUserId: 0,
          newapiUserId: 0,
          newapiUsername: "",
        },
      }),
    );

    render(<OiOiAccountPanel />);
    await flushTimers();

    expect(screen.getByText("$299.64")).toBeInTheDocument();
    expect(mocks.status).not.toHaveBeenCalled();

    await flushTimers(QUOTA_AUTO_REFRESH_INTERVAL_MS);

    expect(mocks.status).toHaveBeenCalledTimes(1);
    expect(screen.getByText("$295.00")).toBeInTheDocument();
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    // status() 返回 oioiUserId: 0 / newapiUserId: 0 时仍应保留首次 bootstrap 的 oioiUserId 与托管账号名
    const userIdButton = screen.getByRole("button", {
      name: /oioiAccount\.userIdLabel:69/,
    });
    expect(userIdButton).toBeInTheDocument();
    expect(userIdButton).not.toHaveTextContent("123");
    expect(screen.getByRole("button", { name: "cdx_u69" })).toBeInTheDocument();
  });

  it("skips interval refresh when page is hidden and refreshes when returning visible after 5 minutes", async () => {
    render(<OiOiAccountPanel />);
    await flushTimers();

    visibilityState = "hidden";
    await flushTimers(QUOTA_AUTO_REFRESH_INTERVAL_MS);
    expect(mocks.status).not.toHaveBeenCalled();

    visibilityState = "visible";
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });

    expect(mocks.status).toHaveBeenCalledTimes(1);
    expect(screen.getByText("$295.00")).toBeInTheDocument();
  });

  it("renders unified Codex launchpad card with black-gold CTA, hides removed reset key action, and clears timer on unmount", async () => {
    const { unmount } = render(<OiOiAccountPanel />);
    await flushTimers();

    const stowedBtn = screen.getByRole("button", {
      name: /oioiAccount\.stowedExhaustedButton/,
    });
    expect(stowedBtn).toBeInTheDocument();
    fireEvent.click(stowedBtn);
    expect(screen.getByTestId("stowed-plans-popover")).toBeInTheDocument();
    expect(
      screen.getByText("oioiAccount.stowedEmptyTitle"),
    ).toBeInTheDocument();
    fireEvent.click(stowedBtn);
    expect(
      screen.queryByTestId("stowed-plans-popover"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("oioiAccount.launchpadTitle")).toBeInTheDocument();
    expect(
      screen.getByText("oioiAccount.defaultModelShort"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("oioiAccount.modelRestartHintShort"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /oioiAccount\.enterHome/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "oioiAccount.rechargeButton" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /oioiAccount\.envCheckAction/ }),
    ).toBeInTheDocument();
    expect(screen.getByText("oioiAccount.envReadyShort")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /oioiAccount\.resetKey|重置密钥/i }),
    ).not.toBeInTheDocument();

    expect(
      screen.getByRole("button", { name: "oioiAccount.quickGuideButton" }),
    ).toBeInTheDocument();
    const modelConfigButton = screen.getByTestId(
      "codex-model-selector-trigger",
    );
    expect(modelConfigButton).toBeInTheDocument();
    expect(modelConfigButton).toHaveTextContent(/gpt-6-sol/);
    expect(
      modelConfigButton.querySelector('[data-model-brand-icon="openai"]'),
    ).toBeInTheDocument();
    expect(
      screen.getByText("oioiAccount.modelConfigDefaultBadge"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("oioiAccount.modelConfigAddPill"),
    ).not.toBeInTheDocument();
    fireEvent.click(modelConfigButton);
    expect(screen.getByTestId("codex-model-picker-menu")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", {
        name: "oioiAccount.modelPickerManageModels",
      }),
    );
    expect(screen.getByTestId("oioi-model-config-dialog")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.rechargeButton" }),
    );
    expect(screen.getByTestId("oioi-topup-dialog")).toBeInTheDocument();

    unmount();
    await flushTimers(QUOTA_AUTO_REFRESH_INTERVAL_MS);
    expect(mocks.status).not.toHaveBeenCalled();

    const { unmount: unmountCatalog } = render(
      <OiOiAccountPanel
        codexAppMode="route"
        managedCurrentModel="gemini-4-carbon"
        managedCatalogModels={[
          "gemini-4-carbon",
          "claude-opus-5-5",
          "gpt-6-astra",
        ]}
      />,
    );
    await flushTimers();
    const catalogTrigger = screen.getByTestId("codex-model-selector-trigger");
    expect(catalogTrigger).toHaveTextContent(/gemini-4-carbon/);
    expect(
      catalogTrigger.querySelector('[data-model-brand-icon="gemini"]'),
    ).toBeInTheDocument();
    expect(
      screen.getByText("oioiAccount.modelConfigCount:3"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("oioiAccount.modelConfigAddPill"),
    ).toBeInTheDocument();

    // 打开浮层，校验真实品牌 Logo、搜索过滤与快速切换模型
    fireEvent.click(catalogTrigger);
    const pickerMenu = screen.getByTestId("codex-model-picker-menu");
    expect(pickerMenu).toBeInTheDocument();
    expect(pickerMenu).toHaveAttribute("data-side", "top");
    expect(pickerMenu.className).toContain("model-dropdown-panel");
    expect(pickerMenu.className).toContain("drop-up");
    expect(pickerMenu.className).toContain("z-[100]");
    expect(pickerMenu.style.width).toContain("--radix-popover-trigger-width");
    expect(pickerMenu.style.width).not.toContain(
      "--radix-popover-anchor-width",
    );
    expect(pickerMenu.style.maxHeight).toContain(
      "--radix-popover-content-available-height",
    );
    expect(
      screen.getByTestId("model-picker-item-gemini-4-carbon"),
    ).toHaveTextContent("oioiAccount.modelPickerDefaultTag");
    expect(
      pickerMenu.querySelector('[data-model-brand-icon="claude"]'),
    ).toBeInTheDocument();

    const searchInput = pickerMenu.querySelector('input[type="text"]');
    expect(searchInput).not.toBeNull();
    fireEvent.change(searchInput!, { target: { value: "claude" } });
    expect(
      screen.getByTestId("model-picker-item-claude-opus-5-5"),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("model-picker-item-gpt-6-astra"),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("model-picker-item-claude-opus-5-5"));
    await flushTimers();
    expect(mocks.setModel).toHaveBeenCalledWith("claude-opus-5-5");
    expect(getCodexRestartReminder()).not.toBeNull();
    unmountCatalog();
  });

  it("opens quick guide spotlight tour, advances steps, and launches model config", async () => {
    render(<OiOiAccountPanel />);
    await flushTimers();

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.quickGuideButton" }),
    );
    const guideDialog = screen.getByTestId("oioi-quick-guide-dialog");
    expect(guideDialog).toBeInTheDocument();
    expect(guideDialog).toHaveAttribute("data-tour-step", "mode-tabs");
    expect(
      screen.getByText("oioiAccount.quickGuideTitle:OiOi-Codex"),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.quickGuideNext" }),
    );
    expect(screen.getByTestId("oioi-quick-guide-dialog")).toHaveAttribute(
      "data-tour-step",
      "quota-card",
    );

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.quickGuideNext" }),
    );
    expect(screen.getByTestId("oioi-quick-guide-dialog")).toHaveAttribute(
      "data-tour-step",
      "model-selector",
    );

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.quickGuideAddModel" }),
    );
    expect(
      screen.queryByTestId("oioi-quick-guide-dialog"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("oioi-model-config-dialog")).toBeInTheDocument();
  });

  it("renders dual weekly and total quota bars when plan resets weekly, and switches cleanly between multiple plans", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const quarterSub: OiOiActiveSubscriptionItem = {
      id: 101,
      planId: 10,
      planTitle: "季卡",
      status: "active",
      unlimitedQuota: false,
      amountTotalUnits: 150_000_000,
      amountUsedUnits: 215_000,
      amountRemainUnits: 149_785_000,
      totalUsd: 300,
      usedUsd: 0.43,
      remainingUsd: 299.57,
      startTime: nowSec - 86400,
      endTime: nowSec + 89 * 86400,
      lastResetTime: nowSec - 86400,
      nextResetTime: nowSec + 2 * 86400,
      durationUnit: "month",
      durationValue: 3,
      quotaResetPeriod: "weekly",
      allowWalletOverflow: false,
    };
    const weekSub: OiOiActiveSubscriptionItem = {
      id: 202,
      planId: 20,
      planTitle: "周卡 7$",
      status: "active",
      unlimitedQuota: false,
      amountTotalUnits: 3_500_000,
      amountUsedUnits: 25_000,
      amountRemainUnits: 3_475_000,
      totalUsd: 7,
      usedUsd: 0.05,
      remainingUsd: 6.95,
      startTime: nowSec - 86400,
      endTime: nowSec + 6 * 86400,
      lastResetTime: 0,
      nextResetTime: 0,
      durationUnit: "day",
      durationValue: 7,
      quotaResetPeriod: "never",
      allowWalletOverflow: false,
    };

    mocks.bootstrap.mockResolvedValue(
      makeBootstrap({
        subscription: {
          hasActive: true,
          activeCount: 2,
          billingPreference: "subscription",
          unlimitedQuota: false,
          totalUsd: 307,
          usedUsd: 0.48,
          remainingUsd: 306.52,
          totalQuotaUnits: 153_500_000,
          usedQuotaUnits: 240_000,
          remainQuotaUnits: 153_260_000,
          quotaPerUnit: 500000,
          primaryPlanTitle: "季卡",
          primaryEndTime: quarterSub.endTime,
          nextResetTime: quarterSub.nextResetTime,
          activeSubscriptions: [weekSub, quarterSub],
        },
      }),
    );

    mocks.listPlans.mockResolvedValue({
      items: [
        {
          id: 1,
          code: "quarter",
          name: "季卡",
          description: "",
          planType: "subscription",
          quotaCents: 30000,
          quotaUsd: 300,
          amountFen: 9900,
          amount: "99.00",
          badge: "",
          sortOrder: 1,
          enabled: true,
          newapiPlanId: 10,
          unlimitedQuota: false,
          totalQuotaUnits: 150_000_000,
          displayTotalQuotaCents: 360000,
          displayTotalQuotaUsd: 3600,
          weeklyQuotaReset: true,
          weeklyQuotaCents: 30000,
          weeklyQuotaUsd: 300,
          durationUnit: "month",
          durationValue: 3,
          quotaResetPeriod: "weekly",
        },
        {
          id: 2,
          code: "week7",
          name: "周卡 7$",
          description: "",
          planType: "subscription",
          quotaCents: 700,
          quotaUsd: 7,
          amountFen: 990,
          amount: "9.90",
          badge: "",
          sortOrder: 2,
          enabled: true,
          newapiPlanId: 20,
          unlimitedQuota: false,
          totalQuotaUnits: 3_500_000,
          displayTotalQuotaCents: 700,
          displayTotalQuotaUsd: 7,
          weeklyQuotaReset: false,
          durationUnit: "day",
          durationValue: 7,
          quotaResetPeriod: "never",
        },
      ],
      currency: "CNY",
      paymentAvailable: true,
      paymentUnavailableReason: "",
    });

    const { container } = render(<OiOiAccountPanel />);
    await flushTimers();

    // 多套餐徽标和切换 tab
    expect(
      screen.getByText("oioiAccount.activePlanCount:2"),
    ).toBeInTheDocument();
    const tablist = screen.getByRole("tablist", {
      name: "oioiAccount.activePlansTabList",
    });
    expect(tablist).toBeInTheDocument();

    // 默认优先选中周期更长的季卡，展示蓝(周限额)+绿(总额度)双进度条与 7 天倒计时
    expect(
      screen.getByText("oioiAccount.weeklyLimitLabel"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("oioiAccount.weeklyRefreshBadge"),
    ).toBeInTheDocument();
    expect(screen.getByText("oioiAccount.totalQuotaLabel")).toBeInTheDocument();
    expect(screen.getByText("$299.57")).toBeInTheDocument();
    expect(screen.getByText("/ $300.00")).toBeInTheDocument();
    expect(screen.getByText("$3599.57")).toBeInTheDocument();
    expect(screen.getByText("/ $3600.00")).toBeInTheDocument();
    expect(container.querySelector('[data-quota-layout="dual"]')).toHaveClass(
      "grid",
      "flex-1",
    );
    expect(tablist).toHaveClass("self-start");
    expect(tablist).toHaveAttribute("data-plan-tabs-compact", "false");
    expect(
      container.querySelector('[data-quota-bar="weekly"]'),
    ).toHaveAttribute("data-quota-theme", "blue");
    expect(container.querySelector('[data-quota-bar="total"]')).toHaveAttribute(
      "data-quota-theme",
      "emerald",
    );
    expect(screen.getByText("2天00时00分钟后重置周限额")).toBeInTheDocument();

    await flushTimers(COUNTDOWN_TICK_INTERVAL_MS);
    expect(screen.getByText("1天23时59分钟后重置周限额")).toBeInTheDocument();

    // 切换到无周限制的周卡 7$：仅显示绿色总额度液态卡片，不显示周限额/每周刷新/倒计时，且展示整数百分比与已用额度
    const weekTab = screen.getByRole("tab", { name: "周卡 7$" });
    expect(weekTab).toHaveTextContent("周卡 7$");
    await act(async () => {
      fireEvent.click(weekTab);
      await Promise.resolve();
    });

    expect(
      screen.queryByText("oioiAccount.weeklyLimitLabel"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("oioiAccount.weeklyRefreshBadge"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/后重置周限额/)).not.toBeInTheDocument();
    expect(container.querySelector('[data-quota-bar="weekly"]')).toBeNull();
    expect(container.querySelector('[data-quota-layout="single"]')).toHaveClass(
      "min-h-[168px]",
      "flex-1",
    );
    expect(container.querySelector('[data-quota-bar="total"]')).toHaveAttribute(
      "data-quota-theme",
      "emerald",
    );
    expect(screen.getByText("oioiAccount.totalQuotaLabel")).toBeInTheDocument();
    expect(screen.getByText("99%")).toBeInTheDocument();
    expect(screen.getByText("$6.95")).toBeInTheDocument();
    expect(screen.getByText("/ $7.00")).toBeInTheDocument();
    expect(
      screen.getByText("oioiAccount.usedQuota:$0.0500"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/oioiAccount\.expiresAtPrefix/),
    ).toBeInTheDocument();
  });

  it("preserves dual weekly and total progress bars when listPlans returns a legacy DB row with weeklyQuotaReset=false", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const quarterSub: OiOiActiveSubscriptionItem = {
      id: 301,
      planId: 10,
      planTitle: "季卡",
      status: "active",
      unlimitedQuota: false,
      amountTotalUnits: 150_000_000,
      amountUsedUnits: 215_000,
      amountRemainUnits: 149_785_000,
      totalUsd: 300,
      usedUsd: 0.43,
      remainingUsd: 299.57,
      startTime: nowSec - 86400,
      endTime: nowSec + 89 * 86400,
      lastResetTime: nowSec - 86400,
      nextResetTime: nowSec + 2 * 86400,
      durationUnit: "month",
      durationValue: 3,
      quotaResetPeriod: "weekly",
      allowWalletOverflow: false,
    };

    mocks.bootstrap.mockResolvedValue(
      makeBootstrap({
        subscription: {
          hasActive: true,
          activeCount: 1,
          billingPreference: "subscription",
          unlimitedQuota: false,
          totalUsd: 300,
          usedUsd: 0.43,
          remainingUsd: 299.57,
          totalQuotaUnits: 150_000_000,
          usedQuotaUnits: 215_000,
          remainQuotaUnits: 149_785_000,
          quotaPerUnit: 500000,
          primaryPlanTitle: "季卡",
          primaryEndTime: quarterSub.endTime,
          nextResetTime: quarterSub.nextResetTime,
          activeSubscriptions: [quarterSub],
        },
      }),
    );

    mocks.listPlans.mockResolvedValue({
      items: [
        {
          id: 1,
          code: "quarter",
          name: "季卡",
          description: "",
          planType: "subscription",
          quotaCents: 30000,
          quotaUsd: 300,
          amountFen: 9900,
          amount: "99.00",
          badge: "",
          sortOrder: 1,
          enabled: true,
          newapiPlanId: 10,
          unlimitedQuota: false,
          totalQuotaUnits: 150_000_000,
          displayTotalQuotaCents: 0,
          displayTotalQuotaUsd: 0,
          weeklyQuotaReset: false,
          weeklyQuotaCents: 0,
          weeklyQuotaUsd: 0,
          durationUnit: "month",
          durationValue: 3,
          quotaResetPeriod: "weekly",
        },
      ],
      currency: "CNY",
      paymentAvailable: true,
      paymentUnavailableReason: "",
    });

    const { container } = render(<OiOiAccountPanel />);
    await flushTimers();

    expect(
      screen.getByText("oioiAccount.weeklyLimitLabel"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("oioiAccount.weeklyRefreshBadge"),
    ).toBeInTheDocument();
    expect(screen.getByText("oioiAccount.totalQuotaLabel")).toBeInTheDocument();
    expect(screen.getByText("$299.57")).toBeInTheDocument();
    expect(screen.getByText("/ $300.00")).toBeInTheDocument();
    expect(screen.getByText("$3599.57")).toBeInTheDocument();
    expect(screen.getByText("/ $3600.00")).toBeInTheDocument();
    expect(
      container.querySelector('[data-quota-bar="weekly"]'),
    ).toHaveAttribute("data-quota-theme", "blue");
    expect(container.querySelector('[data-quota-bar="total"]')).toHaveAttribute(
      "data-quota-theme",
      "emerald",
    );
    expect(screen.getByText("2天00时00分钟后重置周限额")).toBeInTheDocument();
  });

  it("does not auto-prompt when another active plan still has healthy quota, while keeping manual red badge trigger on the low plan", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const trialSub: OiOiActiveSubscriptionItem = {
      id: 201,
      planId: 21,
      planTitle: "体验周卡",
      status: "active",
      unlimitedQuota: false,
      amountTotalUnits: 5_000_000,
      amountUsedUnits: 0,
      amountRemainUnits: 5_000_000,
      totalUsd: 10,
      usedUsd: 0,
      remainingUsd: 10,
      startTime: nowSec - 86400,
      endTime: nowSec + 6 * 86400,
      lastResetTime: 0,
      nextResetTime: 0,
      durationUnit: "day",
      durationValue: 7,
      quotaResetPeriod: "never",
      allowWalletOverflow: false,
    };
    const diamondLowSub: OiOiActiveSubscriptionItem = {
      id: 102,
      planId: 11,
      planTitle: "钻石月卡",
      status: "active",
      unlimitedQuota: false,
      amountTotalUnits: 60_000_000,
      amountUsedUnits: 53_585_000,
      amountRemainUnits: 6_415_000,
      totalUsd: 120,
      usedUsd: 107.17,
      remainingUsd: 12.83,
      startTime: nowSec - 25 * 86400,
      endTime: nowSec + 5 * 86400,
      lastResetTime: nowSec - 86400,
      nextResetTime: nowSec + 6 * 86400,
      durationUnit: "month",
      durationValue: 1,
      quotaResetPeriod: "weekly",
      weeklyQuotaUsd: 120,
      displayTotalQuotaUsd: 480,
      allowWalletOverflow: false,
    };

    mocks.bootstrap.mockResolvedValue(
      makeBootstrap({
        subscription: {
          hasActive: true,
          activeCount: 2,
          billingPreference: "subscription",
          unlimitedQuota: false,
          totalUsd: 490,
          usedUsd: 467.17,
          remainingUsd: 22.83,
          totalQuotaUnits: 245_000_000,
          usedQuotaUnits: 233_585_000,
          remainQuotaUnits: 11_415_000,
          quotaPerUnit: 500000,
          primaryPlanTitle: "体验周卡",
          primaryEndTime: trialSub.endTime,
          nextResetTime: diamondLowSub.nextResetTime,
          // 让健康套餐「体验周卡」默认处于激活态，与副套餐「钻石月卡」低余额并存
          activeSubscriptions: [trialSub, diamondLowSub],
        },
      }),
    );

    const { container } = render(<OiOiAccountPanel />);
    await flushTimers();

    // 账号下仍有 100% 健康套餐时，不自动弹出低余额提示弹窗
    expect(
      screen.queryByTestId("oioi-low-balance-dialog"),
    ).not.toBeInTheDocument();

    // 切到低余额的「钻石月卡」仍显示红色液态警戒与低余额徽标
    fireEvent.click(screen.getByRole("tab", { name: "钻石月卡" }));
    expect(
      container.querySelector('[data-quota-bar="weekly"]'),
    ).toHaveAttribute("data-quota-theme", "red");
    expect(container.querySelector('[data-quota-bar="total"]')).toHaveAttribute(
      "data-quota-theme",
      "red",
    );
    expect(screen.getByText("11%")).toBeInTheDocument();
    expect(screen.getByText("3%")).toBeInTheDocument();
    expect(screen.getByText("oioiAccount.weeklyLowBadge")).toBeInTheDocument();
    expect(
      screen.getByTestId("low-quota-stack-cta-weekly"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("low-quota-stack-cta-total")).toBeInTheDocument();

    // 点击红色「即将消耗殆尽」胶囊可手动打开弹窗，且弹窗保留 fixed 定位不被 relative 覆盖
    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.quotaLowBadge" }),
    );
    const dialog = screen.getByTestId("oioi-low-balance-dialog");
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveClass("fixed");
    expect(dialog).not.toHaveClass("relative");

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.lowBalanceViewNow" }),
    );
    expect(
      screen.queryByTestId("oioi-low-balance-dialog"),
    ).not.toBeInTheDocument();
    expect(container.querySelector("#oioi-quota-card")).toHaveClass(
      "quota-card-highlight",
    );
    expect(mocks.toastInfo).toHaveBeenCalledWith(
      "oioiAccount.lowBalanceLocatedToast",
    );
  });

  it("auto-prompts low-balance modal once per session with fixed positioning when all active plans are below 20%", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const diamondLowSub: OiOiActiveSubscriptionItem = {
      id: 102,
      planId: 11,
      planTitle: "钻石月卡",
      status: "active",
      unlimitedQuota: false,
      amountTotalUnits: 60_000_000,
      amountUsedUnits: 53_585_000,
      amountRemainUnits: 6_415_000,
      totalUsd: 120,
      usedUsd: 107.17,
      remainingUsd: 12.83,
      startTime: nowSec - 25 * 86400,
      endTime: nowSec + 5 * 86400,
      lastResetTime: nowSec - 86400,
      nextResetTime: nowSec + 6 * 86400,
      durationUnit: "month",
      durationValue: 1,
      quotaResetPeriod: "weekly",
      weeklyQuotaUsd: 120,
      displayTotalQuotaUsd: 480,
      allowWalletOverflow: false,
    };

    mocks.bootstrap.mockResolvedValue(
      makeBootstrap({
        subscription: {
          hasActive: true,
          activeCount: 1,
          billingPreference: "subscription",
          unlimitedQuota: false,
          totalUsd: 120,
          usedUsd: 107.17,
          remainingUsd: 12.83,
          totalQuotaUnits: 60_000_000,
          usedQuotaUnits: 53_585_000,
          remainQuotaUnits: 6_415_000,
          quotaPerUnit: 500000,
          primaryPlanTitle: "钻石月卡",
          primaryEndTime: diamondLowSub.endTime,
          nextResetTime: diamondLowSub.nextResetTime,
          activeSubscriptions: [diamondLowSub],
        },
      }),
    );

    const { container, unmount } = render(<OiOiAccountPanel />);
    await flushTimers();

    const dialog = screen.getByTestId("oioi-low-balance-dialog");
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveClass("fixed");
    expect(dialog).not.toHaveClass("relative");
    expect(
      screen.getByText("oioiAccount.lowBalanceDialogTitle"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("oioiAccount.lowBalanceDialogDesc"),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.lowBalanceViewNow" }),
    );
    expect(
      screen.queryByTestId("oioi-low-balance-dialog"),
    ).not.toBeInTheDocument();
    expect(mocks.toastInfo).toHaveBeenCalledWith(
      "oioiAccount.lowBalanceLocatedToast",
    );
    expect(container.querySelector("#oioi-quota-card")).toHaveClass(
      "quota-card-highlight",
    );

    // 同一会话内重新渲染不会再次自动弹出
    unmount();
    render(<OiOiAccountPanel />);
    await flushTimers();
    expect(
      screen.queryByTestId("oioi-low-balance-dialog"),
    ).not.toBeInTheDocument();
  });

  it("renders the proxy-free Chinese launch switch off by default and persists toggle", async () => {
    render(<OiOiAccountPanel />);
    await flushTimers();

    const toggle = screen.getByRole("switch", {
      name: "oioiAccount.zhLaunchLabel",
    });
    expect(toggle).toHaveAttribute("aria-checked", "false");

    await act(async () => {
      fireEvent.click(toggle);
      await Promise.resolve();
    });

    expect(mocks.setDesktopZhLaunch).toHaveBeenCalledWith(true);
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(getCodexRestartReminder()?.summary).toBe(
      "oioiAccount.zhLaunchEnabledToast",
    );
  });

  it("shows localized toast when openDesktopApp returns launchedZhVerified", async () => {
    mocks.openDesktopApp.mockResolvedValue({
      appName: "ChatGPT",
      outcome: "launchedZhVerified",
      zhEnabled: true,
      localeConfirmed: true,
      cjkControlCount: 11,
    });

    render(<OiOiAccountPanel />);
    await flushTimers();

    const launchBtn = screen.getByRole("button", {
      name: "oioiAccount.launchNow",
    });
    await act(async () => {
      fireEvent.click(launchBtn);
      await Promise.resolve();
    });

    expect(mocks.openDesktopApp).toHaveBeenCalledWith({ forceRestart: false });
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "oioiAccount.launchAppZhSuccess:ChatGPT",
    );
  });

  it("prompts for restart on alreadyRunningNeedsRestart and passes forceRestart on confirm", async () => {
    mocks.openDesktopApp
      .mockResolvedValueOnce({
        appName: "ChatGPT",
        outcome: "alreadyRunningNeedsRestart",
        zhEnabled: false,
        localeConfirmed: false,
        cjkControlCount: 0,
      })
      .mockResolvedValueOnce({
        appName: "ChatGPT",
        outcome: "launchedZhVerified",
        zhEnabled: true,
        localeConfirmed: true,
        cjkControlCount: 9,
      });

    render(<OiOiAccountPanel />);
    await flushTimers();

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "oioiAccount.launchNow" }),
      );
      await Promise.resolve();
    });

    const dialog = screen.getByTestId("confirm-dialog");
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveTextContent(
      "oioiAccount.launchAppRestartTitle:ChatGPT",
    );

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", {
          name: "oioiAccount.launchAppRestartConfirm",
        }),
      );
      await Promise.resolve();
    });

    expect(mocks.openDesktopApp).toHaveBeenNthCalledWith(1, {
      forceRestart: false,
    });
    expect(mocks.openDesktopApp).toHaveBeenNthCalledWith(2, {
      forceRestart: true,
    });
    expect(screen.queryByTestId("confirm-dialog")).not.toBeInTheDocument();
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "oioiAccount.launchAppZhSuccess:ChatGPT",
    );
  });

  it("shows detail message when alreadyRunningNeedsRestart includes detail and refreshes providers after restart", async () => {
    const detail =
      "检测到 Codex 模型或模式配置已更新，需要先关闭并重新启动客户端才能加载最新模型列表。";
    const onProvidersMutated = vi.fn();
    mocks.openDesktopApp
      .mockResolvedValueOnce({
        appName: "ChatGPT",
        outcome: "alreadyRunningNeedsRestart",
        zhEnabled: false,
        localeConfirmed: false,
        cjkControlCount: 0,
        detail,
      })
      .mockResolvedValueOnce({
        appName: "ChatGPT",
        outcome: "launchedNormal",
        zhEnabled: false,
        localeConfirmed: false,
        cjkControlCount: 0,
      });

    render(<OiOiAccountPanel onProvidersMutated={onProvidersMutated} />);
    await flushTimers();
    onProvidersMutated.mockClear();

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "oioiAccount.launchNow" }),
      );
      await Promise.resolve();
    });

    const dialog = screen.getByTestId("confirm-dialog");
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveTextContent(detail);

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", {
          name: "oioiAccount.launchAppRestartConfirm",
        }),
      );
      await Promise.resolve();
    });

    expect(mocks.openDesktopApp).toHaveBeenNthCalledWith(1, {
      forceRestart: false,
    });
    expect(mocks.openDesktopApp).toHaveBeenNthCalledWith(2, {
      forceRestart: true,
    });
    expect(onProvidersMutated).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("confirm-dialog")).not.toBeInTheDocument();
  });

  it("replaces zh launch toggle with unlock pill when locked and enables switch after unlock", async () => {
    mocks.bootstrap.mockResolvedValue(
      makeBootstrap({
        desktopZhEntitlement: {
          featureCode: "desktop_zh_launch",
          paywallEnabled: true,
          unlocked: false,
          priceFen: 500,
          price: "5.00",
          paymentAvailable: true,
          paymentUnavailableReason: "",
        },
      }),
    );

    render(<OiOiAccountPanel />);
    await flushTimers();

    expect(
      screen.queryByRole("switch", { name: "oioiAccount.zhLaunchLabel" }),
    ).not.toBeInTheDocument();
    const unlockBtn = screen.getByRole("button", {
      name: "oioiAccount.zhLaunchUnlockButton:5",
    });
    expect(unlockBtn).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(unlockBtn);
      await Promise.resolve();
    });

    expect(screen.getByTestId("desktop-zh-unlock-dialog")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "mock-complete-zh-unlock" }),
      );
      await Promise.resolve();
    });

    expect(mocks.setDesktopZhLaunch).toHaveBeenCalledWith(true);
    const toggle = screen.getByRole("switch", {
      name: "oioiAccount.zhLaunchLabel",
    });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(getCodexRestartReminder()?.summary).toBe(
      "oioiAccount.zhUnlockSuccessAndEnabledToast",
    );
  });

  it("reverts switch to unlock pill when status polling reports entitlement revocation", async () => {
    mocks.getDesktopZhLaunch.mockResolvedValue(true);
    mocks.bootstrap.mockResolvedValue(
      makeBootstrap({
        desktopZhEntitlement: {
          featureCode: "desktop_zh_launch",
          paywallEnabled: true,
          unlocked: true,
          priceFen: 500,
          price: "5.00",
          paymentAvailable: true,
          source: "purchase",
        },
      }),
    );
    mocks.status.mockResolvedValue(
      makeStatus({
        desktopZhEntitlement: {
          featureCode: "desktop_zh_launch",
          paywallEnabled: true,
          unlocked: false,
          priceFen: 880,
          price: "8.80",
          paymentAvailable: true,
        },
      }),
    );

    render(<OiOiAccountPanel />);
    await flushTimers();

    expect(
      screen.getByRole("switch", { name: "oioiAccount.zhLaunchLabel" }),
    ).toHaveAttribute("aria-checked", "true");

    await flushTimers(QUOTA_AUTO_REFRESH_INTERVAL_MS);

    expect(
      screen.queryByRole("switch", { name: "oioiAccount.zhLaunchLabel" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "oioiAccount.zhLaunchUnlockButton:8.8",
      }),
    ).toBeInTheDocument();
  });

  it("replaces the launchpad image skill switch with the Codex tutorial button while keeping proxy-free Chinese toggle", async () => {
    render(<OiOiAccountPanel />);
    await flushTimers();

    expect(
      screen.queryByRole("switch", { name: "oioiAccount.imageSkillLabel" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "oioiAccount.zhLaunchLabel" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("oioiAccount.zhLaunchExperimentalBadge"),
    ).not.toBeInTheDocument();

    const tutorialBtn = screen.getByRole("button", {
      name: /oioiAccount\.codexTutorialButton/,
    });
    expect(
      screen.queryByTestId("oioi-codex-tutorial-dialog"),
    ).not.toBeInTheDocument();

    fireEvent.click(tutorialBtn);
    expect(
      screen.getByTestId("oioi-codex-tutorial-dialog"),
    ).toBeInTheDocument();
  });

  it("shows distinct toast on manual resync depending on syncedToLive", async () => {
    mocks.bootstrap.mockResolvedValue(makeBootstrap({ syncedToLive: false }));
    render(<OiOiAccountPanel />);
    await flushTimers();

    const resyncBtn = screen.getByRole("button", {
      name: "oioiAccount.resync",
    });

    await act(async () => {
      fireEvent.click(resyncBtn);
      await Promise.resolve();
    });

    expect(mocks.toastSuccess).toHaveBeenLastCalledWith(
      "已刷新 OiOi 托管配置（当前仍保持其他算力模式）",
    );

    mocks.bootstrap.mockResolvedValue(makeBootstrap({ syncedToLive: true }));
    await act(async () => {
      fireEvent.click(resyncBtn);
      await Promise.resolve();
    });

    expect(mocks.toastSuccess).toHaveBeenLastCalledWith(
      "已同步 OiOi 托管配置到 Codex",
    );
  });

  it("centers a single prominent subscribe CTA inside the empty subscription card and opens TopUpDialog", async () => {
    mocks.bootstrap.mockResolvedValue(
      makeBootstrap({
        subscription: {
          hasActive: false,
          activeCount: 0,
          billingPreference: "subscription",
          unlimitedQuota: false,
          totalUsd: 0,
          usedUsd: 0,
          remainingUsd: 0,
          totalQuotaUnits: 0,
          usedQuotaUnits: 0,
          remainQuotaUnits: 0,
          quotaPerUnit: 500000,
          activeSubscriptions: [],
        },
      }),
    );

    const { container } = render(<OiOiAccountPanel />);
    await flushTimers();

    const emptyCard = container.querySelector('[data-quota-layout="empty"]');
    expect(emptyCard).not.toBeNull();

    const subscribeButtons = screen.getAllByRole("button", {
      name: "oioiAccount.subscribePlan",
    });
    expect(subscribeButtons).toHaveLength(1);
    expect(emptyCard).toContainElement(subscribeButtons[0]);
    expect(screen.queryByTestId("oioi-topup-dialog")).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(subscribeButtons[0]);
      await Promise.resolve();
    });

    expect(screen.getByTestId("oioi-topup-dialog")).toBeInTheDocument();
  });

  it("fills 100% quota cards cleanly with white top-row contrast, scales partial water proportionally, and handles 0% empty state", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const fullDualSub: OiOiActiveSubscriptionItem = {
      id: 401,
      planId: 40,
      planTitle: "黑金月卡",
      status: "active",
      unlimitedQuota: false,
      amountTotalUnits: 100_000_000,
      amountUsedUnits: 0,
      amountRemainUnits: 100_000_000,
      totalUsd: 200,
      usedUsd: 0,
      remainingUsd: 200,
      startTime: nowSec - 86400,
      endTime: nowSec + 30 * 86400,
      lastResetTime: nowSec - 86400,
      nextResetTime: nowSec + 6 * 86400,
      durationUnit: "month",
      durationValue: 1,
      quotaResetPeriod: "weekly",
      weeklyQuotaUsd: 200,
      displayTotalQuotaUsd: 800,
      allowWalletOverflow: false,
    };

    // 1) 100% 双栏满格：无 slosh 倾斜，data-quota-fill="full"，顶部标题与胶囊反白高对比
    mocks.bootstrap.mockResolvedValueOnce(
      makeBootstrap({
        subscription: {
          hasActive: true,
          activeCount: 1,
          billingPreference: "subscription",
          unlimitedQuota: false,
          totalUsd: 800,
          usedUsd: 0,
          remainingUsd: 800,
          totalQuotaUnits: 400_000_000,
          usedQuotaUnits: 0,
          remainQuotaUnits: 400_000_000,
          quotaPerUnit: 500000,
          primaryPlanTitle: "黑金月卡",
          primaryEndTime: fullDualSub.endTime,
          nextResetTime: fullDualSub.nextResetTime,
          activeSubscriptions: [fullDualSub],
        },
      }),
    );

    const { container, unmount } = render(<OiOiAccountPanel />);
    await flushTimers();

    const weeklyFullBar = container.querySelector('[data-quota-bar="weekly"]');
    const totalFullBar = container.querySelector('[data-quota-bar="total"]');
    expect(weeklyFullBar).toHaveAttribute("data-quota-fill", "full");
    expect(weeklyFullBar).toHaveAttribute("data-quota-height", "100.0");
    expect(weeklyFullBar?.querySelector(".water-tank-slosh")).toBeNull();
    expect(totalFullBar).toHaveAttribute("data-quota-fill", "full");
    expect(totalFullBar).toHaveAttribute("data-quota-height", "100.0");
    expect(totalFullBar?.querySelector(".water-tank-slosh")).toBeNull();
    expect(screen.getByText("oioiAccount.weeklyLimitLabel")).toHaveClass(
      "text-white",
    );
    expect(screen.getByText("oioiAccount.weeklyRefreshBadge")).toHaveClass(
      "text-white",
    );
    expect(screen.getByText("oioiAccount.totalQuotaLabel")).toHaveClass(
      "text-white",
    );
    expect(screen.getByText("oioiAccount.quotaSufficientBadge")).toHaveClass(
      "text-white",
    );
    unmount();

    // 2) 70% 单栏比例水位：data-quota-fill="partial" (70 * 0.92 = 64.4)，顶部深色文字，底部 70% 反白
    mocks.bootstrap.mockResolvedValueOnce(
      makeBootstrap({
        subscription: {
          hasActive: true,
          activeCount: 1,
          billingPreference: "subscription",
          unlimitedQuota: false,
          totalUsd: 120,
          usedUsd: 35.87,
          remainingUsd: 84.13,
          totalQuotaUnits: 60_000_000,
          usedQuotaUnits: 17_935_000,
          remainQuotaUnits: 42_065_000,
          quotaPerUnit: 500000,
          primaryPlanTitle: "白银月卡",
          primaryEndTime: nowSec + 20 * 86400,
          activeSubscriptions: [
            {
              id: 402,
              planId: 41,
              planTitle: "白银月卡",
              status: "active",
              unlimitedQuota: false,
              amountTotalUnits: 60_000_000,
              amountUsedUnits: 17_935_000,
              amountRemainUnits: 42_065_000,
              totalUsd: 120,
              usedUsd: 35.87,
              remainingUsd: 84.13,
              startTime: nowSec - 86400,
              endTime: nowSec + 20 * 86400,
              lastResetTime: 0,
              nextResetTime: 0,
              durationUnit: "month",
              durationValue: 1,
              quotaResetPeriod: "never",
              allowWalletOverflow: false,
            },
          ],
        },
      }),
    );

    const { container: c70, unmount: unmount70 } = render(<OiOiAccountPanel />);
    await flushTimers();
    await flushTimers(QUOTA_WATER_RISE_DURATION_MS + 100);

    const bar70 = c70.querySelector('[data-quota-bar="total"]');
    expect(bar70).toHaveAttribute("data-quota-fill", "partial");
    expect(bar70).toHaveAttribute("data-quota-height", "64.5");
    expect(bar70?.querySelector(".water-tank-slosh")).not.toBeNull();
    expect(screen.getByText("oioiAccount.totalQuotaLabel")).not.toHaveClass(
      "text-white",
    );
    expect(screen.getByText("70%")).toHaveClass("text-white");
    unmount70();

    // 3) 0% 耗尽水位：data-quota-fill="empty" (0.0)，红色主题，无波浪倾斜
    mocks.bootstrap.mockResolvedValueOnce(
      makeBootstrap({
        subscription: {
          hasActive: true,
          activeCount: 1,
          billingPreference: "subscription",
          unlimitedQuota: false,
          totalUsd: 100,
          usedUsd: 100,
          remainingUsd: 0,
          totalQuotaUnits: 50_000_000,
          usedQuotaUnits: 50_000_000,
          remainQuotaUnits: 0,
          quotaPerUnit: 500000,
          primaryPlanTitle: "耗尽测试卡",
          primaryEndTime: nowSec + 10 * 86400,
          activeSubscriptions: [],
        },
      }),
    );

    const { container: c0, unmount: unmount0 } = render(<OiOiAccountPanel />);
    await flushTimers();

    const bar0 = c0.querySelector('[data-quota-bar="total"]');
    expect(bar0).toHaveAttribute("data-quota-fill", "empty");
    expect(bar0).toHaveAttribute("data-quota-height", "0.0");
    expect(bar0).toHaveAttribute("data-quota-theme", "red");
    expect(bar0?.querySelector(".water-tank-slosh")).toBeNull();
    unmount0();

    // 4) 无限额度卡：满格绿液 + 顶部标题及已用胶囊反白
    mocks.bootstrap.mockResolvedValueOnce(
      makeBootstrap({
        subscription: {
          hasActive: true,
          activeCount: 1,
          billingPreference: "subscription",
          unlimitedQuota: true,
          totalUsd: 0,
          usedUsd: 12.5,
          remainingUsd: 0,
          totalQuotaUnits: 0,
          usedQuotaUnits: 6_250_000,
          remainQuotaUnits: 0,
          quotaPerUnit: 500000,
          primaryPlanTitle: "无限畅享卡",
          primaryEndTime: nowSec + 30 * 86400,
          activeSubscriptions: [],
        },
      }),
    );

    const { container: cUnl } = render(<OiOiAccountPanel />);
    await flushTimers();

    const barUnl = cUnl.querySelector('[data-quota-bar="total"]');
    expect(barUnl).toHaveAttribute("data-quota-fill", "full");
    expect(barUnl).toHaveAttribute("data-quota-height", "100.0");
    expect(screen.getByText("oioiAccount.totalQuotaLabel")).toHaveClass(
      "text-white",
    );
    expect(screen.getByText("oioiAccount.usedQuota:$12.50")).toHaveClass(
      "text-white",
    );
  });

  it("syncs managed Codex models from Model Plaza on startup, manual resync, and login without polling on 5-minute status refresh", async () => {
    const onProvidersMutated = vi.fn();
    mocks.getAllProviders.mockResolvedValue({
      "oioi-managed": {
        id: "oioi-managed",
        name: "OiOi Codex",
        settingsConfig: {
          auth: { OPENAI_API_KEY: "sk-test" },
          config:
            'model_provider = "custom"\nmodel = "gpt-6-sol"\n\n[model_providers.custom]\nbase_url = "https://api.oioibot.com/v1"\n',
          modelCatalog: { models: [{ model: "gpt-6-sol" }] },
        },
      },
    });
    mocks.listModelPricing.mockResolvedValue({
      siteUrl: "https://api.oioibot.com",
      pricingUrl: "https://api.oioibot.com/pricing",
      fetchedAt: 1700000000,
      quotaPerUnit: 500000,
      usdExchangeRate: 1,
      quotaDisplayType: "USD",
      currentModel: "gpt-6-sol",
      managedProviderReady: true,
      autoGroups: ["default"],
      groupRatio: { default: 1 },
      usableGroup: { default: "默认" },
      vendors: [],
      supportedEndpoint: {},
      recommendedOrder: [],
      requestOrder: [],
      tokenOrder: [],
      models: [
        {
          modelName: "gpt-6-sol",
          description: "",
          icon: "",
          vendorId: 1,
          quotaType: 0,
          modelRatio: 1,
          modelPrice: 0,
          completionRatio: 1,
          ownerBy: "",
          enableGroups: ["default"],
          supportedEndpointTypes: ["openai"],
          tags: [],
        },
        {
          modelName: "gpt-6.3-astra",
          description: "",
          icon: "",
          vendorId: 1,
          quotaType: 0,
          modelRatio: 1,
          modelPrice: 0,
          completionRatio: 1,
          ownerBy: "",
          enableGroups: ["default"],
          supportedEndpointTypes: ["openai"],
          tags: [],
        },
        {
          modelName: "claude-sonnet-4",
          description: "",
          icon: "",
          vendorId: 2,
          quotaType: 0,
          modelRatio: 1,
          modelPrice: 0,
          completionRatio: 1,
          ownerBy: "",
          enableGroups: ["default"],
          supportedEndpointTypes: ["openai"],
          tags: [],
        },
      ],
    });

    const { unmount } = render(
      <OiOiAccountPanel onProvidersMutated={onProvidersMutated} />,
    );
    await flushTimers();

    // 1) 启动时自动强制同步广场直连模型（仅 Codex 系列）
    expect(mocks.listModelPricing).toHaveBeenCalledTimes(1);
    expect(mocks.saveModelConfig).toHaveBeenCalledTimes(1);
    expect(mocks.saveModelConfig).toHaveBeenLastCalledWith(
      expect.objectContaining({
        defaultModel: "gpt-6-sol",
        preserveActiveProvider: true,
      }),
    );
    expect(
      mocks.saveModelConfig.mock.calls[0][0].catalogModels?.map((m) => m.model),
    ).toEqual(["gpt-6-sol", "gpt-6.3-astra"]);

    // 2) 5 分钟额度轮询绝不触发模型广场同步
    await flushTimers(QUOTA_AUTO_REFRESH_INTERVAL_MS);
    expect(mocks.status).toHaveBeenCalledTimes(1);
    expect(mocks.listModelPricing).toHaveBeenCalledTimes(1);
    expect(mocks.saveModelConfig).toHaveBeenCalledTimes(1);

    // 3) 手动点击「重新同步」强制同步并保持不抢切当前供应商
    const resyncBtn = screen.getByRole("button", {
      name: "oioiAccount.resync",
    });
    await act(async () => {
      fireEvent.click(resyncBtn);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mocks.listModelPricing).toHaveBeenCalledTimes(2);
    expect(mocks.saveModelConfig).toHaveBeenCalledTimes(2);
    expect(mocks.saveModelConfig).toHaveBeenLastCalledWith(
      expect.objectContaining({
        preserveActiveProvider: true,
      }),
    );
    unmount();

    // 4) 登录成功同样自动同步模型广场（允许首次激活托管供应商）
    mocks.getSession.mockResolvedValueOnce({
      authenticated: false,
      origin: "https://oioiart.com",
      user: null,
    });
    mocks.login.mockResolvedValueOnce(makeBootstrap());

    render(<OiOiAccountPanel onProvidersMutated={onProvidersMutated} />);
    await flushTimers();

    const loginBtn = screen.getByRole("button", {
      name: /oioiAccount\.loginButton/,
    });
    await act(async () => {
      fireEvent.click(loginBtn);
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(mocks.listModelPricing).toHaveBeenCalledTimes(3);
    expect(mocks.saveModelConfig).toHaveBeenCalledTimes(3);
    expect(mocks.saveModelConfig).toHaveBeenLastCalledWith(
      expect.objectContaining({
        preserveActiveProvider: false,
      }),
    );
  });

  it("auto-opens quick guide once on first use and persists seen state", async () => {
    window.localStorage.removeItem(QUICK_GUIDE_SEEN_STORAGE_KEY);

    const { unmount } = render(<OiOiAccountPanel />);
    await flushTimers();
    expect(
      screen.queryByTestId("oioi-quick-guide-dialog"),
    ).not.toBeInTheDocument();

    await flushTimers(600);
    expect(screen.getByTestId("oioi-quick-guide-dialog")).toBeInTheDocument();
    expect(window.localStorage.getItem(QUICK_GUIDE_SEEN_STORAGE_KEY)).toBe("1");

    unmount();

    // Subsequent mounts do not auto-open again, while manual button still works
    render(<OiOiAccountPanel />);
    await flushTimers(700);
    expect(
      screen.queryByTestId("oioi-quick-guide-dialog"),
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.quickGuideButton" }),
    );
    expect(screen.getByTestId("oioi-quick-guide-dialog")).toBeInTheDocument();
  });

  it("defers first-use quick guide while an external dialog is open", async () => {
    window.localStorage.removeItem(QUICK_GUIDE_SEEN_STORAGE_KEY);
    const externalDialog = document.createElement("div");
    externalDialog.setAttribute("role", "dialog");
    externalDialog.setAttribute("data-state", "open");
    document.body.appendChild(externalDialog);

    try {
      render(<OiOiAccountPanel />);
      await flushTimers(600);
      expect(
        screen.queryByTestId("oioi-quick-guide-dialog"),
      ).not.toBeInTheDocument();
      expect(
        window.localStorage.getItem(QUICK_GUIDE_SEEN_STORAGE_KEY),
      ).toBeNull();

      externalDialog.remove();
      await flushTimers(700);
      expect(screen.getByTestId("oioi-quick-guide-dialog")).toBeInTheDocument();
      expect(window.localStorage.getItem(QUICK_GUIDE_SEEN_STORAGE_KEY)).toBe(
        "1",
      );
    } finally {
      externalDialog.remove();
    }
  });

  it("plays quota water rise animation on load and manual refresh, then settles", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const weeklySub: OiOiActiveSubscriptionItem = {
      id: 11,
      planId: 2,
      planTitle: "黑金月卡",
      status: "active",
      unlimitedQuota: false,
      amountTotalUnits: 100_000_000,
      amountUsedUnits: 20_000_000,
      amountRemainUnits: 80_000_000,
      totalUsd: 200,
      usedUsd: 40,
      remainingUsd: 160,
      startTime: nowSec - 86400,
      endTime: nowSec + 29 * 86400,
      lastResetTime: nowSec - 86400,
      nextResetTime: nowSec + 6 * 86400,
      displayTotalQuotaUsd: 800,
      weeklyQuotaReset: true,
      weeklyQuotaUsd: 200,
      allowWalletOverflow: false,
    };
    mocks.bootstrap.mockResolvedValue(
      makeBootstrap({
        subscription: {
          hasActive: true,
          activeCount: 1,
          billingPreference: "subscription",
          unlimitedQuota: false,
          totalUsd: 200,
          usedUsd: 40,
          remainingUsd: 160,
          totalQuotaUnits: 100_000_000,
          usedQuotaUnits: 20_000_000,
          remainQuotaUnits: 80_000_000,
          quotaPerUnit: 500000,
          primaryPlanTitle: "黑金月卡",
          primaryEndTime: nowSec + 29 * 86400,
          nextResetTime: nowSec + 6 * 86400,
          activeSubscriptions: [weeklySub],
        },
      }),
    );

    const { container } = render(<OiOiAccountPanel />);
    await flushTimers(100);

    const weeklyBar = container.querySelector('[data-quota-bar="weekly"]');
    const totalBar = container.querySelector('[data-quota-bar="total"]');
    expect(weeklyBar).toHaveAttribute("data-quota-animating", "true");
    expect(totalBar).toHaveAttribute("data-quota-animating", "true");

    await flushTimers(QUOTA_WATER_RISE_DURATION_MS + 100);
    expect(weeklyBar).toHaveAttribute("data-quota-animating", "false");
    expect(totalBar).toHaveAttribute("data-quota-animating", "false");

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "oioiAccount.resync" }),
      );
      await Promise.resolve();
    });
    await flushTimers(100);

    expect(
      container.querySelector('[data-quota-bar="weekly"]'),
    ).toHaveAttribute("data-quota-animating", "true");
    expect(container.querySelector('[data-quota-bar="total"]')).toHaveAttribute(
      "data-quota-animating",
      "true",
    );
  });

  it("auto-enables image capability on login when syncedToLive is not false", async () => {
    const onSkillsMutated = vi.fn();
    mocks.getSession.mockResolvedValueOnce({
      authenticated: false,
      origin: "https://oioiart.com",
      user: null,
    });
    mocks.login.mockResolvedValueOnce(makeBootstrap({ syncedToLive: true }));
    mocks.getBuiltin.mockResolvedValue([
      makeBuiltinImageSkill({
        installed: false,
        installedId: undefined,
        enabledInCodex: false,
        mcpEnabledInCodex: false,
      }),
    ]);

    render(<OiOiAccountPanel onSkillsMutated={onSkillsMutated} />);
    await flushTimers();

    const loginBtn = screen.getByRole("button", {
      name: /oioiAccount\.loginButton/,
    });
    await act(async () => {
      fireEvent.click(loginBtn);
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(mocks.installBuiltin).toHaveBeenCalledWith(
      "builtin:chatgpt-image",
      "codex",
    );
    expect(onSkillsMutated).toHaveBeenCalledTimes(1);
  });

  it("masks new-api error branding in sync error banners", async () => {
    mocks.bootstrap.mockRejectedValue(
      new Error("签发托管访问令牌失败: new-api error (status 429): HTTP 429"),
    );

    render(<OiOiAccountPanel />);
    await flushTimers();

    expect(
      screen.getByText(
        "签发托管访问令牌失败: 服务器错误 (status 429): HTTP 429",
      ),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/new[- ]?api/i);
  });

  it("switches between Codex and WorkBuddy access modes with placeholder launchpad and themed CTA", async () => {
    render(<OiOiAccountPanel />);
    await flushTimers();

    const codexTab = screen.getByRole("button", {
      name: "oioiAccount.codexAccessMode",
    });
    const wbTab = screen.getByRole("button", {
      name: "oioiAccount.workbuddyAccessMode",
    });
    expect(codexTab).toHaveAttribute("aria-pressed", "true");
    expect(wbTab).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.getByRole("button", { name: "oioiAccount.launchNow" }),
    ).toHaveAttribute("data-hover-theme", "oioi-blue");

    fireEvent.click(wbTab);
    expect(wbTab).toHaveAttribute("aria-pressed", "true");
    expect(codexTab).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.getByText("oioiAccount.workbuddyLaunchpadTitle"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("oioiAccount.workbuddyReadyBadge"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("oioiAccount.workbuddyQuotaShareHint"),
    ).toBeInTheDocument();

    const wbLaunchBtn = screen.getByRole("button", {
      name: "oioiAccount.launchWorkbuddyClient",
    });
    expect(wbLaunchBtn).toHaveAttribute("data-hover-theme", "workbuddy-green");
    fireEvent.click(wbLaunchBtn);
    expect(mocks.openDesktopApp).not.toHaveBeenCalled();
    expect(mocks.toastInfo).toHaveBeenCalledWith(
      "oioiAccount.workbuddyComingSoonToast",
    );

    fireEvent.click(codexTab);
    expect(codexTab).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("oioiAccount.launchpadTitle")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "oioiAccount.launchNow" }),
    ).toHaveAttribute("data-hover-theme", "oioi-blue");
  });

  it("toggles Codex extended mode inline inside the model bar and shows Edit models only when active", async () => {
    const onToggleExtendedMode = vi.fn();
    const { rerender } = render(
      <OiOiAccountPanel
        codexAppMode="direct"
        onToggleExtendedMode={onToggleExtendedMode}
      />,
    );
    await flushTimers();

    const toggle = screen.getByTestId("codex-extended-mode-toggle");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.queryByText("oioiAccount.modelConfigAddPill"),
    ).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(onToggleExtendedMode).toHaveBeenCalledWith(true);

    rerender(
      <OiOiAccountPanel
        codexAppMode="route"
        onToggleExtendedMode={onToggleExtendedMode}
      />,
    );
    expect(screen.getByTestId("codex-extended-mode-toggle")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.getByText("oioiAccount.modelConfigAddPill"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("codex-extended-mode-toggle"));
    expect(onToggleExtendedMode).toHaveBeenLastCalledWith(false);
  });

  it("shows spinner, switching label, and disables clicks while Codex extended mode is pending", async () => {
    const onToggleExtendedMode = vi.fn();
    render(
      <OiOiAccountPanel
        codexAppMode="direct"
        onToggleExtendedMode={onToggleExtendedMode}
        extendedModePending
      />,
    );
    await flushTimers();

    const toggle = screen.getByTestId("codex-extended-mode-toggle");
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveAttribute("aria-busy", "true");
    expect(toggle).toHaveTextContent("oioiAccount.extendedModeSwitching");
    const spinner = screen.getByTestId("codex-extended-mode-spinner");
    expect(spinner).toHaveClass("animate-spin");

    fireEvent.click(toggle);
    expect(onToggleExtendedMode).not.toHaveBeenCalled();
  });

  it("renders persistent flat underwater bubbles, bursts bubbles on tank click, pops surface ripples, and cleans up", async () => {
    const randomSpy = vi.spyOn(Math, "random").mockReturnValue(0.5);
    try {
      const { container } = render(<OiOiAccountPanel />);
      await flushTimers();

      const persistentLayer = container.querySelector(
        '[data-underwater-bubbles="persistent"]',
      );
      const burstLayer = container.querySelector(
        '[data-underwater-bubbles="burst"]',
      );
      const ripplesLayer = container.querySelector("[data-underwater-ripples]");
      expect(
        persistentLayer?.querySelectorAll(".underwater-bubble"),
      ).toHaveLength(8);
      expect(burstLayer?.querySelectorAll(".underwater-bubble")).toHaveLength(
        0,
      );

      const tank = container.querySelector('[data-quota-layout="single"]');
      expect(tank).not.toBeNull();
      fireEvent.click(tank!, { clientX: 120 });
      expect(
        burstLayer?.querySelectorAll(".underwater-bubble").length,
      ).toBeGreaterThanOrEqual(2);

      // With Math.random() = 0.5, duration = 4.15s, i=1 delay = 0.14s -> ripple spawns at ~3518ms
      await flushTimers(3800);
      expect(
        ripplesLayer?.querySelectorAll(".surface-pop-ring").length,
      ).toBeGreaterThanOrEqual(1);

      // Advance past bubble + ripple cleanup timeouts
      await flushTimers(4000);
      expect(burstLayer?.querySelectorAll(".underwater-bubble")).toHaveLength(
        0,
      );
      expect(ripplesLayer?.querySelectorAll(".surface-pop-ring")).toHaveLength(
        0,
      );
    } finally {
      randomSpy.mockRestore();
    }
  });

  it("stows exhausted unexpired plans in a floating drawer while keeping available plans active", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const availableSub: OiOiActiveSubscriptionItem = {
      id: 501,
      planId: 50,
      planTitle: "体验周卡",
      status: "active",
      unlimitedQuota: false,
      amountTotalUnits: 5_000_000,
      amountUsedUnits: 500_000,
      amountRemainUnits: 4_500_000,
      totalUsd: 10,
      usedUsd: 1,
      remainingUsd: 9,
      startTime: nowSec - 86400,
      endTime: nowSec + 6 * 86400,
      lastResetTime: 0,
      nextResetTime: 0,
      durationUnit: "day",
      durationValue: 7,
      quotaResetPeriod: "never",
      allowWalletOverflow: false,
    };
    const exhaustedSub: OiOiActiveSubscriptionItem = {
      id: 502,
      planId: 51,
      planTitle: "旧体验卡",
      status: "active",
      unlimitedQuota: false,
      amountTotalUnits: 5_000_000,
      amountUsedUnits: 5_000_000,
      amountRemainUnits: 0,
      totalUsd: 10,
      usedUsd: 10,
      remainingUsd: 0,
      startTime: nowSec - 5 * 86400,
      endTime: nowSec + 2 * 86400,
      lastResetTime: 0,
      nextResetTime: 0,
      durationUnit: "day",
      durationValue: 7,
      quotaResetPeriod: "never",
      allowWalletOverflow: false,
    };

    const expiredSub: OiOiActiveSubscriptionItem = {
      id: 503,
      planId: 52,
      planTitle: "上月过期卡",
      status: "expired",
      unlimitedQuota: false,
      amountTotalUnits: 5_000_000,
      amountUsedUnits: 2_500_000,
      amountRemainUnits: 2_500_000,
      totalUsd: 10,
      usedUsd: 5,
      remainingUsd: 5,
      startTime: nowSec - 35 * 86400,
      endTime: nowSec - 5 * 86400,
      lastResetTime: 0,
      nextResetTime: 0,
      durationUnit: "month",
      durationValue: 1,
      quotaResetPeriod: "never",
      allowWalletOverflow: false,
    };

    mocks.bootstrap.mockResolvedValue(
      makeBootstrap({
        subscription: {
          hasActive: true,
          activeCount: 2,
          billingPreference: "subscription",
          unlimitedQuota: false,
          totalUsd: 20,
          usedUsd: 11,
          remainingUsd: 9,
          totalQuotaUnits: 10_000_000,
          usedQuotaUnits: 5_500_000,
          remainQuotaUnits: 4_500_000,
          quotaPerUnit: 500000,
          primaryPlanTitle: "体验周卡",
          primaryEndTime: availableSub.endTime,
          activeSubscriptions: [availableSub, exhaustedSub],
          inactiveSubscriptions: [expiredSub],
        },
      }),
    );

    render(<OiOiAccountPanel />);
    await flushTimers();

    // Available count badge reflects 1 available plan, and exhausted + expired plans are stowed
    expect(
      screen.getByText("oioiAccount.activePlanCount:1"),
    ).toBeInTheDocument();
    const stowedTrigger = screen.getByRole("button", {
      name: /oioiAccount\.stowedExhaustedButton/,
    });
    expect(stowedTrigger).toHaveTextContent("2");
    expect(screen.getByRole("tab", { name: "体验周卡" })).toBeInTheDocument();
    expect(
      screen.queryByRole("tab", { name: "旧体验卡" }),
    ).not.toBeInTheDocument();

    // Open drawer and verify both depleted and expired entries appear
    fireEvent.click(stowedTrigger);
    expect(screen.getByTestId("stowed-plans-popover")).toBeInTheDocument();
    expect(screen.getByText("旧体验卡")).toBeInTheDocument();
    expect(screen.getByText("上月过期卡")).toBeInTheDocument();
    expect(
      screen.getByText("oioiAccount.stowedStatusExhausted"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("oioiAccount.stowedStatusExpired"),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.stowedPreview" }),
    );
    expect(
      screen.queryByTestId("stowed-plans-popover"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("oioiAccount.emptyTankDepletedHint"),
    ).toBeInTheDocument();

    // Return to available plan from empty tank overlay
    fireEvent.click(
      screen.getByRole("button", {
        name: "oioiAccount.emptyTankReturnAvailable",
      }),
    );
    expect(
      screen.queryByText("oioiAccount.emptyTankDepletedHint"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("$9.00")).toBeInTheDocument();
  });

  it("keeps cached panel visible with spinning refresh icon while silently refreshing on remount", async () => {
    const initialBootstrap = makeBootstrap({
      subscription: {
        hasActive: true,
        activeCount: 1,
        billingPreference: "subscription",
        unlimitedQuota: false,
        totalUsd: 20,
        usedUsd: 7.5,
        remainingUsd: 12.5,
        totalQuotaUnits: 10_000_000,
        usedQuotaUnits: 3_750_000,
        remainQuotaUnits: 6_250_000,
        quotaPerUnit: 500000,
        primaryPlanTitle: "缓存季卡",
        primaryEndTime: 1893456000,
        nextResetTime: 1800000000,
        activeSubscriptions: [],
      },
    });
    mocks.bootstrap.mockResolvedValueOnce(initialBootstrap);

    const { unmount } = render(<OiOiAccountPanel />);
    await flushTimers();
    expect(screen.getByText("$12.50")).toBeInTheDocument();
    expect(screen.getByText("缓存季卡")).toBeInTheDocument();
    unmount();

    let resolveRemountBootstrap!: (data: OiOiBootstrapView) => void;
    const pendingBootstrap = new Promise<OiOiBootstrapView>((resolve) => {
      resolveRemountBootstrap = resolve;
    });
    mocks.bootstrap.mockReturnValueOnce(pendingBootstrap);

    render(<OiOiAccountPanel />);
    // 首帧即维持原面板展示，不退回到“正在检查登录状态...”
    expect(
      screen.queryByText("oioiAccount.checkingSession"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("$12.50")).toBeInTheDocument();
    expect(screen.getByText("缓存季卡")).toBeInTheDocument();

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const refreshBtn = screen.getByRole("button", {
      name: "oioiAccount.resync",
    });
    expect(refreshBtn.querySelector("svg")).toHaveClass("animate-spin");

    await act(async () => {
      resolveRemountBootstrap(
        makeBootstrap({
          subscription: {
            hasActive: true,
            activeCount: 1,
            billingPreference: "subscription",
            unlimitedQuota: false,
            totalUsd: 20,
            usedUsd: 1.75,
            remainingUsd: 18.25,
            totalQuotaUnits: 10_000_000,
            usedQuotaUnits: 875_000,
            remainQuotaUnits: 9_125_000,
            quotaPerUnit: 500000,
            primaryPlanTitle: "缓存季卡",
            primaryEndTime: 1893456000,
            nextResetTime: 1800000000,
            activeSubscriptions: [],
          },
        }),
      );
      await Promise.resolve();
    });
    await flushTimers();

    expect(
      screen.queryByText("oioiAccount.checkingSession"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("$18.25")).toBeInTheDocument();
    expect(refreshBtn.querySelector("svg")).not.toHaveClass("animate-spin");
  });

  it("hydrates from localStorage snapshot on cold reload and clears snapshot when session expires", async () => {
    mocks.bootstrap.mockResolvedValueOnce(
      makeBootstrap({
        subscription: {
          hasActive: true,
          activeCount: 1,
          billingPreference: "subscription",
          unlimitedQuota: false,
          totalUsd: 25,
          usedUsd: 4.0,
          remainingUsd: 21.0,
          totalQuotaUnits: 12_500_000,
          usedQuotaUnits: 2_000_000,
          remainQuotaUnits: 10_500_000,
          quotaPerUnit: 500000,
          primaryPlanTitle: "持久化月卡",
          primaryEndTime: 1893456000,
          nextResetTime: 1800000000,
          activeSubscriptions: [],
        },
      }),
    );

    const { unmount } = render(<OiOiAccountPanel />);
    await flushTimers();
    expect(
      window.localStorage.getItem(OIOI_ACCOUNT_PANEL_CACHE_STORAGE_KEY),
    ).not.toBeNull();
    unmount();

    // 模拟刷新/重开：清空内存单例但保留 localStorage
    resetMemoryOiOiAccountPanelSnapshotForTest();
    const onAuthStateChange = vi.fn();
    mocks.getSession.mockResolvedValueOnce({
      authenticated: false,
      origin: "https://oioiart.com",
      user: null,
    });

    render(<OiOiAccountPanel onAuthStateChange={onAuthStateChange} />);
    // 首帧直接从 localStorage 呈现完整面板，不闪烁 checkingSession
    expect(
      screen.queryByText("oioiAccount.checkingSession"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("$21.00")).toBeInTheDocument();
    expect(screen.getByText("持久化月卡")).toBeInTheDocument();

    await flushTimers();
    expect(
      window.localStorage.getItem(OIOI_ACCOUNT_PANEL_CACHE_STORAGE_KEY),
    ).toBeNull();
    expect(onAuthStateChange).toHaveBeenCalledWith(false);
  });

  it("renders a bounded scrollable plan rail and quick-jump popover when there are many active plans", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const manyPlans: OiOiActiveSubscriptionItem[] = Array.from(
      { length: 8 },
      (_, idx) => {
        const remainingUsd = 10 - idx;
        const usedUsd = idx;
        return {
          id: 900 + idx,
          planId: 90,
          planTitle: "体验月卡",
          status: "active",
          unlimitedQuota: false,
          amountTotalUnits: 5_000_000,
          amountUsedUnits: usedUsd * 500_000,
          amountRemainUnits: remainingUsd * 500_000,
          totalUsd: 10,
          usedUsd,
          remainingUsd,
          startTime: nowSec - 86400,
          endTime: nowSec + (30 - idx) * 86400,
          lastResetTime: 0,
          nextResetTime: 0,
          durationUnit: "month",
          durationValue: 1,
          quotaResetPeriod: "never",
          allowWalletOverflow: false,
        };
      },
    );

    mocks.bootstrap.mockResolvedValueOnce(
      makeBootstrap({
        subscription: {
          hasActive: true,
          activeCount: manyPlans.length,
          billingPreference: "subscription",
          unlimitedQuota: false,
          totalUsd: 80,
          usedUsd: 28,
          remainingUsd: 52,
          totalQuotaUnits: 40_000_000,
          usedQuotaUnits: 14_000_000,
          remainQuotaUnits: 26_000_000,
          quotaPerUnit: 500000,
          primaryPlanTitle: "体验月卡",
          primaryEndTime: manyPlans[0].endTime,
          activeSubscriptions: manyPlans,
          inactiveSubscriptions: [],
        },
      }),
    );

    const { container } = render(<OiOiAccountPanel />);
    await flushTimers();

    const quotaCard = container.querySelector("#oioi-quota-card");
    expect(quotaCard).toHaveClass("relative", "min-w-0");

    const refreshBtn = screen.getByRole("button", {
      name: "oioiAccount.resync",
    });
    expect(refreshBtn).toHaveClass(
      "absolute",
      "right-5",
      "top-5",
      "sm:right-6",
      "sm:top-6",
    );
    expect(refreshBtn.parentElement).toBe(quotaCard);

    const inlineWrapper = container.querySelector(
      '[data-plan-switcher-layout="inline"]',
    );
    expect(inlineWrapper).toBeInTheDocument();

    const countLabel = screen.getByText("oioiAccount.activePlanCount:8");
    const countTrigger = countLabel.closest("button");
    expect(countTrigger).not.toBeNull();
    expect(inlineWrapper?.parentElement).toContainElement(
      countTrigger as HTMLButtonElement,
    );

    const tablist = screen.getByRole("tablist", {
      name: "oioiAccount.activePlansTabList",
    });
    expect(tablist).toHaveClass(
      "min-w-0",
      "max-w-full",
      "flex-nowrap",
      "overflow-x-auto",
      "no-scrollbar",
      "self-start",
    );
    expect(tablist).toHaveAttribute("data-plan-tabs-compact", "true");
    expect(tablist).not.toHaveClass("shrink-0");
    expect(tablist).not.toHaveClass("flex-wrap");

    for (let i = 1; i <= 8; i += 1) {
      const tab = screen.getByRole("tab", { name: `体验月卡 #${i}` });
      expect(tab).toBeInTheDocument();
      expect(tab).toHaveTextContent(i === 1 ? "体验月卡 #1" : `#${i}`);
      expect(tab).toHaveAttribute("title", `体验月卡 #${i}`);
    }

    // 默认选中 #1 ($10.00)，点击 #8 切换为 $3.00，#8 展开完整名称而 #1 收起为编号
    expect(screen.getByText("$10.00")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "体验月卡 #8" }));
    expect(screen.getByText("$3.00")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "体验月卡 #8" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: "体验月卡 #8" })).toHaveTextContent(
      "体验月卡 #8",
    );
    expect(screen.getByRole("tab", { name: "体验月卡 #1" })).toHaveTextContent(
      "#1",
    );

    // 点击「8 个套餐」按钮展开全部套餐总览浮层（合计剩余 $52.00）
    fireEvent.click(countTrigger as HTMLButtonElement);

    const popover = screen.getByTestId("active-plans-popover");
    expect(popover).toBeInTheDocument();
    expect(document.body.contains(popover)).toBe(true);
    expect(quotaCard?.closest("section")?.contains(popover)).toBe(false);
    expect(
      screen.getByText("oioiAccount.activePlansTotalRemaining:$52.00"),
    ).toBeInTheDocument();
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(8);

    // 点击浮层中的 #3 切换并关闭浮层，#3 展开完整名称而 #8 收起为编号
    fireEvent.click(screen.getByRole("option", { name: /体验月卡 #3/ }));
    expect(
      screen.queryByTestId("active-plans-popover"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("$8.00")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "体验月卡 #3" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: "体验月卡 #3" })).toHaveTextContent(
      "体验月卡 #3",
    );
    expect(screen.getByRole("tab", { name: "体验月卡 #8" })).toHaveTextContent(
      "#8",
    );

    // 再次展开后点击底部「失效/过期套餐」按钮应关闭全部套餐浮层（互斥）
    fireEvent.click(countTrigger as HTMLButtonElement);
    expect(screen.getByTestId("active-plans-popover")).toBeInTheDocument();
    const stowedTrigger = screen.getByRole("button", {
      name: /oioiAccount\.stowedExhaustedButton/,
    });
    fireEvent.click(stowedTrigger);
    expect(
      screen.queryByTestId("active-plans-popover"),
    ).not.toBeInTheDocument();
    const stowedPopover = screen.getByTestId("stowed-plans-popover");
    expect(stowedPopover).toBeInTheDocument();
    expect(document.body.contains(stowedPopover)).toBe(true);
    expect(quotaCard?.closest("section")?.contains(stowedPopover)).toBe(false);
  });

  it("shows stack-quota CTA only when single water tank turns red (between 0% and 20%) and opens TopUpDialog on click", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const makeSinglePlan = (
      id: number,
      title: string,
      remainingUsd: number,
      totalUsd: number,
      endOffsetDays: number,
    ): OiOiActiveSubscriptionItem => ({
      id,
      planId: 91,
      planTitle: title,
      status: "active",
      unlimitedQuota: false,
      amountTotalUnits: totalUsd * 500_000,
      amountUsedUnits: (totalUsd - remainingUsd) * 500_000,
      amountRemainUnits: remainingUsd * 500_000,
      totalUsd,
      usedUsd: totalUsd - remainingUsd,
      remainingUsd,
      startTime: nowSec - 86400,
      endTime: nowSec + endOffsetDays * 86400,
      lastResetTime: 0,
      nextResetTime: 0,
      durationUnit: "month",
      durationValue: 1,
      quotaResetPeriod: "never",
      allowWalletOverflow: false,
    });

    const healthyPlan = makeSinglePlan(951, "健康月卡", 63, 100, 30);
    const redPlan = makeSinglePlan(952, "告警月卡", 15, 100, 20);
    const emptyPlan = makeSinglePlan(953, "耗尽月卡", 0, 100, 10);

    mocks.bootstrap.mockResolvedValueOnce(
      makeBootstrap({
        subscription: {
          hasActive: true,
          activeCount: 3,
          billingPreference: "subscription",
          unlimitedQuota: false,
          totalUsd: 300,
          usedUsd: 222,
          remainingUsd: 78,
          totalQuotaUnits: 150_000_000,
          usedQuotaUnits: 111_000_000,
          remainQuotaUnits: 39_000_000,
          quotaPerUnit: 500000,
          primaryPlanTitle: "健康月卡",
          primaryEndTime: healthyPlan.endTime,
          activeSubscriptions: [healthyPlan, redPlan, emptyPlan],
          inactiveSubscriptions: [],
        },
      }),
    );

    const { container } = render(<OiOiAccountPanel />);
    await flushTimers();

    // 健康绿色水位（63%）不显示
    expect(container.querySelector('[data-quota-bar="total"]')).toHaveAttribute(
      "data-quota-theme",
      "emerald",
    );
    expect(screen.queryByTestId("low-quota-stack-cta")).not.toBeInTheDocument();

    // 切到红色水位（15%）：显示按钮，点击打开充值弹窗
    fireEvent.click(screen.getByRole("tab", { name: "告警月卡" }));
    expect(container.querySelector('[data-quota-bar="total"]')).toHaveAttribute(
      "data-quota-theme",
      "red",
    );
    const ctaBtn = screen.getByTestId("low-quota-stack-cta");
    expect(ctaBtn).toHaveTextContent("oioiAccount.lowQuotaStackCta");
    expect(screen.queryByTestId("oioi-topup-dialog")).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(ctaBtn);
      await Promise.resolve();
    });
    expect(screen.getByTestId("oioi-topup-dialog")).toBeInTheDocument();

    // 打开「失效/过期套餐」抽屉查看 0% 耗尽套餐：已有耗尽遮罩，不重复显示按钮
    const stowedTrigger = screen.getByRole("button", {
      name: /oioiAccount\.stowedExhaustedButton/,
    });
    fireEvent.click(stowedTrigger);
    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.stowedPreview" }),
    );
    expect(
      screen.getByText("oioiAccount.emptyTankDepletedHint"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("low-quota-stack-cta")).not.toBeInTheDocument();
  });

  it("fires new_plan fireworks once on newly detected backend plans and absorbs onSubscriptionUpdated silently", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const makeSubItem = (id: number, title: string, remainingUsd: number) => ({
      id,
      planId: id,
      planTitle: title,
      status: "active",
      startTime: nowSec - 60,
      endTime: nowSec + 30 * 86400,
      totalUsd: remainingUsd,
      usedUsd: 0,
      remainingUsd,
      unlimitedQuota: false,
      amountTotalUnits: remainingUsd * 500000,
      amountUsedUnits: 0,
      amountRemainUnits: remainingUsd * 500000,
      lastResetTime: 0,
      nextResetTime: 0,
      durationUnit: "month",
      durationValue: 1,
      quotaResetPeriod: "never",
      allowWalletOverflow: false,
    });

    // 1) 首次加载为空套餐，仅建立基线不放烟花
    mocks.bootstrap.mockResolvedValueOnce(
      makeBootstrap({
        subscription: {
          hasActive: false,
          activeCount: 0,
          billingPreference: "subscription",
          unlimitedQuota: false,
          totalUsd: 0,
          usedUsd: 0,
          remainingUsd: 0,
          totalQuotaUnits: 0,
          usedQuotaUnits: 0,
          remainQuotaUnits: 0,
          quotaPerUnit: 500000,
          primaryPlanTitle: "",
          primaryEndTime: 0,
          activeSubscriptions: [],
          inactiveSubscriptions: [],
        },
      }),
    );

    render(<OiOiAccountPanel />);
    await flushTimers();
    expect(mocks.launchCelebrationFireworks).not.toHaveBeenCalled();

    // 2) 5 分钟静默轮询检测到后台加的第一个套餐：触发烟花 + Toast + 自动切到新套餐
    const adminPlan = makeSubItem(701, "后台赠礼月卡", 100);
    mocks.status.mockResolvedValue(
      makeStatus({
        subscription: {
          hasActive: true,
          activeCount: 1,
          billingPreference: "subscription",
          unlimitedQuota: false,
          totalUsd: 100,
          usedUsd: 0,
          remainingUsd: 100,
          totalQuotaUnits: 50_000_000,
          usedQuotaUnits: 0,
          remainQuotaUnits: 50_000_000,
          quotaPerUnit: 500000,
          primaryPlanTitle: adminPlan.planTitle,
          primaryEndTime: adminPlan.endTime,
          activeSubscriptions: [adminPlan],
          inactiveSubscriptions: [],
        },
      }),
    );

    await flushTimers(QUOTA_AUTO_REFRESH_INTERVAL_MS);
    expect(mocks.launchCelebrationFireworks).toHaveBeenCalledTimes(1);
    expect(mocks.launchCelebrationFireworks).toHaveBeenCalledWith("new_plan");
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "oioiAccount.newPlanArrivedToast:后台赠礼月卡",
    );
    expect(screen.getByText("$100.00")).toBeInTheDocument();

    // 3) 再次静默轮询同一套餐不重复燃放烟花
    await flushTimers(QUOTA_AUTO_REFRESH_INTERVAL_MS);
    expect(mocks.launchCelebrationFireworks).toHaveBeenCalledTimes(1);

    // 4) 通过站内购包/卡密兑换 onSubscriptionUpdated 传入新套餐：静默吸收基线，不重复放烟花或弹双份 Toast
    const selfBuyPlan = makeSubItem(999, "站内新购月卡", 50);
    mocks.status.mockResolvedValue(
      makeStatus({
        subscription: {
          hasActive: true,
          activeCount: 2,
          billingPreference: "subscription",
          unlimitedQuota: false,
          totalUsd: 150,
          usedUsd: 0,
          remainingUsd: 150,
          totalQuotaUnits: 75_000_000,
          usedQuotaUnits: 0,
          remainQuotaUnits: 75_000_000,
          quotaPerUnit: 500000,
          primaryPlanTitle: adminPlan.planTitle,
          primaryEndTime: adminPlan.endTime,
          activeSubscriptions: [adminPlan, selfBuyPlan],
          inactiveSubscriptions: [],
        },
      }),
    );

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.rechargeButton" }),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "mock-sub-updated" }));
      await Promise.resolve();
    });
    expect(mocks.launchCelebrationFireworks).toHaveBeenCalledTimes(1);
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1);

    // 5) 后续静默轮询再看到该站内新购套餐，也已被基线吸收不再补放烟花
    await flushTimers(QUOTA_AUTO_REFRESH_INTERVAL_MS);
    expect(mocks.launchCelebrationFireworks).toHaveBeenCalledTimes(1);
  });
});
