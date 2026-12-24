import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  OiOiAccountPanel,
  QUICK_GUIDE_SEEN_STORAGE_KEY,
} from "@/components/oioi/OiOiAccountPanel";
import { clearOiOiAccountPanelSnapshot } from "@/components/oioi/oioiAccountPanelCache";
import type {
  OiOiBootstrapView,
  OiOiSessionView,
  OiOiStatusView,
} from "@/lib/api/oioiAccount";
import type { BuiltinSkillInfo } from "@/lib/api/skills";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn<() => Promise<OiOiSessionView>>(),
  bootstrap: vi.fn<() => Promise<OiOiBootstrapView>>(),
  status: vi.fn<() => Promise<OiOiStatusView>>(),
  listPlans: vi.fn(),
  getDesktopZhLaunch: vi.fn<() => Promise<boolean>>(),
  setDesktopZhLaunch: vi.fn<(enabled: boolean) => Promise<boolean>>(),
  getBuiltin: vi.fn<() => Promise<BuiltinSkillInfo[]>>(),
  openExternal: vi.fn<(url: string) => Promise<void>>(),
}));

vi.mock("@/config/edition", () => ({
  APP_EDITION: "agent",
  IS_AGENT_EDITION: true,
  APP_DISPLAY_NAME: "OiOi-GPT",
  AGENT_DOWNLOAD_PAGE_URL:
    "https://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev/releases/oioi-gpt/index.html",
  resolveAppEdition: () => "agent",
  applyEditionBrand: (text: string) =>
    text.split("OiOi-Codex").join("OiOi-GPT"),
}));

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) => {
        if (options && "id" in options) return `${key}:${options.id}`;
        if (options && "price" in options) return `${key}:${options.price}`;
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
    getDesktopZhLaunch: mocks.getDesktopZhLaunch,
    setDesktopZhLaunch: mocks.setDesktopZhLaunch,
    login: vi.fn(),
    logout: vi.fn(),
    setModel: vi.fn(),
    fetchModels: vi.fn(),
    saveModelConfig: vi.fn(),
    openDesktopApp: vi.fn(),
  },
}));

vi.mock("@/lib/api", () => ({
  settingsApi: {
    openExternal: mocks.openExternal,
  },
}));

vi.mock("@/lib/api/skills", () => ({
  skillsApi: {
    getBuiltin: mocks.getBuiltin,
  },
}));

vi.mock("@/lib/api/mcp", () => ({
  mcpApi: {
    toggleApp: vi.fn(),
  },
}));

vi.mock("@/lib/toast", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock("@/components/oioi/OiOiTopUpDialog", () => ({
  OiOiTopUpDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="oioi-topup-dialog" /> : null,
}));

vi.mock("@/components/oioi/OiOiRedeemDialog", () => ({
  OiOiRedeemDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="oioi-redeem-dialog" /> : null,
}));

vi.mock("@/components/oioi/OiOiEnvCheckDialog", () => ({
  OiOiEnvCheckDialog: () => null,
}));

vi.mock("@/components/oioi/OiOiModelConfigDialog", () => ({
  OiOiModelConfigDialog: () => null,
}));

vi.mock("@/components/oioi/OiOiDesktopZhUnlockDialog", async () => {
  const actual = await vi.importActual<
    typeof import("@/components/oioi/OiOiDesktopZhUnlockDialog")
  >("@/components/oioi/OiOiDesktopZhUnlockDialog");
  return {
    formatCompactYuan: actual.formatCompactYuan,
    OiOiDesktopZhUnlockDialog: ({ open }: { open: boolean }) =>
      open ? <div data-testid="desktop-zh-unlock-dialog" /> : null,
  };
});

function makeBootstrap(
  overrides: Partial<OiOiBootstrapView> = {},
): OiOiBootstrapView {
  return {
    origin: "https://oioiart.com",
    user: {
      id: 1,
      username: "agent_user",
      displayName: "代理用户",
      role: "user",
    },
    account: {
      id: 10,
      oioiUserId: 1,
      newapiUserId: 888,
      newapiUsername: "cdx_agent_1",
      currentGroup: "auto",
      activeTokenId: 77,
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
    subscription: null,
    desktopZhEntitlement: {
      featureCode: "desktop_zh_launch",
      paywallEnabled: true,
      unlocked: false,
      priceFen: 500,
      price: "5.00",
      paymentAvailable: true,
    },
    groups: [{ id: "auto", label: "auto" }],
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

async function flushRender() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("OiOiAccountPanel (Agent Edition)", () => {
  beforeEach(() => {
    clearOiOiAccountPanelSnapshot();
    window.sessionStorage.clear();
    window.localStorage.setItem(QUICK_GUIDE_SEEN_STORAGE_KEY, "1");
    mocks.getSession.mockResolvedValue({
      authenticated: true,
      origin: "https://oioiart.com",
      user: {
        id: 1,
        username: "agent_user",
        displayName: "代理用户",
        role: "user",
      },
    });
    mocks.bootstrap.mockResolvedValue(makeBootstrap());
    mocks.status.mockResolvedValue({
      origin: "https://oioiart.com",
      account: makeBootstrap().account,
      balance: makeBootstrap().balance,
      subscription: null,
      groups: [{ id: "auto", label: "auto" }],
    });
    mocks.listPlans.mockResolvedValue({
      items: [],
      currency: "CNY",
      paymentAvailable: true,
      paymentUnavailableReason: "",
    });
    mocks.getDesktopZhLaunch.mockResolvedValue(false);
    mocks.setDesktopZhLaunch.mockResolvedValue(true);
    mocks.getBuiltin.mockResolvedValue([]);
    mocks.openExternal.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    clearOiOiAccountPanelSnapshot();
    window.sessionStorage.clear();
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  it("hides homepage button, opens RedeemDialog instead of TopUpDialog, and keeps desktop-zh unlock", async () => {
    render(<OiOiAccountPanel />);
    await flushRender();

    expect(
      screen.queryByRole("button", { name: "oioiAccount.enterHome" }),
    ).not.toBeInTheDocument();

    expect(
      screen.getByText("oioiAccount.noSubStartHintAgent"),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.activateWithCode" }),
    );
    expect(screen.getByTestId("oioi-redeem-dialog")).toBeInTheDocument();
    expect(screen.queryByTestId("oioi-topup-dialog")).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: "oioiAccount.zhLaunchUnlockButton:5",
      }),
    );
    expect(screen.getByTestId("desktop-zh-unlock-dialog")).toBeInTheDocument();
  });

  it("uses redeemCodeButton label in footer when subscription is already active", async () => {
    mocks.bootstrap.mockResolvedValue(
      makeBootstrap({
        subscription: {
          hasActive: true,
          activeCount: 1,
          billingPreference: "subscription",
          unlimitedQuota: false,
          totalUsd: 100,
          usedUsd: 10,
          remainingUsd: 90,
          totalQuotaUnits: 50000000,
          usedQuotaUnits: 5000000,
          remainQuotaUnits: 45000000,
          quotaPerUnit: 500000,
          primaryPlanTitle: "代理卡",
          primaryEndTime: 1893456000,
          activeSubscriptions: [],
        },
      }),
    );

    render(<OiOiAccountPanel />);
    await flushRender();

    expect(
      screen.queryByRole("button", { name: "oioiAccount.enterHome" }),
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.redeemCodeButton" }),
    );
    expect(screen.getByTestId("oioi-redeem-dialog")).toBeInTheDocument();
    expect(screen.queryByTestId("oioi-topup-dialog")).not.toBeInTheDocument();
  });

  it("shows activation-code low-balance copy instead of top-up prompt in Agent Edition", async () => {
    mocks.bootstrap.mockResolvedValue(
      makeBootstrap({
        subscription: {
          hasActive: true,
          activeCount: 1,
          billingPreference: "subscription",
          unlimitedQuota: false,
          totalUsd: 100,
          usedUsd: 90,
          remainingUsd: 10,
          totalQuotaUnits: 50000000,
          usedQuotaUnits: 45000000,
          remainQuotaUnits: 5000000,
          quotaPerUnit: 500000,
          primaryPlanTitle: "代理卡",
          primaryEndTime: 1893456000,
          activeSubscriptions: [],
        },
      }),
    );

    render(<OiOiAccountPanel />);
    await flushRender();

    const dialog = screen.getByTestId("oioi-low-balance-dialog");
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveClass("fixed");
    expect(dialog).not.toHaveClass("relative");
    expect(
      screen.getByText("oioiAccount.lowBalanceDialogDescAgent"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("oioiAccount.lowBalanceDialogDesc"),
    ).not.toBeInTheDocument();
  });
});
