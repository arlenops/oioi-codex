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
  QUOTA_AUTO_REFRESH_INTERVAL_MS,
} from "@/components/oioi/OiOiAccountPanel";
import type {
  OiOiBootstrapView,
  OiOiSessionView,
  OiOiStatusView,
} from "@/lib/api/oioiAccount";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn<() => Promise<OiOiSessionView>>(),
  bootstrap: vi.fn<() => Promise<OiOiBootstrapView>>(),
  status: vi.fn<() => Promise<OiOiStatusView>>(),
  copyText: vi.fn<(text: string) => Promise<void>>(),
  openExternal: vi.fn<(url: string) => Promise<void>>(),
  toastSuccess: vi.fn<(msg: string) => void>(),
  toastError: vi.fn<(msg: string) => void>(),
  toastInfo: vi.fn<(msg: string) => void>(),
}));

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) => {
        if (options && "id" in options) return `${key}:${options.id}`;
        if (options && "value" in options) return `${key}:${options.value}`;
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
  OIOI_ORIGIN_PRESETS: [{ label: "prod", value: "https://oioiart.com" }],
  oioiAccountApi: {
    getSession: mocks.getSession,
    bootstrap: mocks.bootstrap,
    status: mocks.status,
    login: vi.fn(),
    logout: vi.fn(),
    switchGroup: vi.fn(),
    setModel: vi.fn(),
    rotateKey: vi.fn(),
    openDesktopApp: vi.fn(),
  },
}));

vi.mock("@/lib/clipboard", () => ({
  copyText: mocks.copyText,
}));

vi.mock("@/lib/api", () => ({
  settingsApi: {
    openExternal: mocks.openExternal,
  },
}));

vi.mock("@/lib/toast", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    info: mocks.toastInfo,
  },
}));

vi.mock("@/components/ConfirmDialog", () => ({
  ConfirmDialog: () => null,
}));

vi.mock("@/components/oioi/OiOiTopUpDialog", () => ({
  OiOiTopUpDialog: () => null,
}));

vi.mock("@/components/oioi/OiOiEnvCheckDialog", () => ({
  OiOiEnvCheckDialog: () => null,
}));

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

function makeStatus(overrides: Partial<OiOiStatusView> = {}): OiOiStatusView {
  const base = makeBootstrap();
  return {
    origin: base.origin,
    account: {
      ...base.account,
      // 模拟 /api/codex/status 不返回 newapiUserId（Rust #[serde(default)] 为 0）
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
    visibilityState = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibilityState,
    });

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
    mocks.bootstrap.mockResolvedValue(makeBootstrap());
    mocks.status.mockResolvedValue(makeStatus());
    mocks.copyText.mockResolvedValue(undefined);
    mocks.openExternal.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    visibilityState = "visible";
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("displays New API user ID under the username and copies ID on click", async () => {
    render(<OiOiAccountPanel />);
    await flushTimers();

    const userIdButton = screen.getByRole("button", {
      name: /oioiAccount\.userIdLabel:123/,
    });
    expect(userIdButton).toHaveTextContent("cdx_u7");

    await act(async () => {
      fireEvent.click(userIdButton);
      await Promise.resolve();
    });

    expect(mocks.copyText).toHaveBeenCalledWith("123");
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "oioiAccount.userIdCopied:123",
    );
  });

  it("auto-refreshes quota every 5 minutes silently while preserving newapiUserId", async () => {
    render(<OiOiAccountPanel />);
    await flushTimers();

    expect(screen.getByText("$299.64")).toBeInTheDocument();
    expect(mocks.status).not.toHaveBeenCalled();

    await flushTimers(QUOTA_AUTO_REFRESH_INTERVAL_MS);

    expect(mocks.status).toHaveBeenCalledTimes(1);
    expect(screen.getByText("$295.00")).toBeInTheDocument();
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    // status() 返回 newapiUserId: 0 时仍应保留首次 bootstrap 的 ID
    expect(
      screen.getByRole("button", { name: /oioiAccount\.userIdLabel:123/ }),
    ).toBeInTheDocument();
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

  it("renders bottom-aligned route/model controls, auto-refresh hint, launch subtitle, and clears timer on unmount", async () => {
    const { unmount } = render(<OiOiAccountPanel />);
    await flushTimers();

    expect(
      screen.getByText("oioiAccount.autoRefreshQuotaHint"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("oioiAccount.launchCodexClientDesc"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /oioiAccount\.enterHome/ }),
    ).toBeInTheDocument();

    const routeGroupLabel = screen.getByText("oioiAccount.routeGroupShort");
    const defaultModelLabel = screen.getByText("oioiAccount.defaultModelShort");
    expect(routeGroupLabel.parentElement).toHaveClass(
      "flex",
      "h-full",
      "flex-col",
      "justify-between",
    );
    expect(defaultModelLabel.parentElement).toHaveClass(
      "flex",
      "h-full",
      "flex-col",
      "justify-between",
    );

    unmount();
    await flushTimers(QUOTA_AUTO_REFRESH_INTERVAL_MS);
    expect(mocks.status).not.toHaveBeenCalled();
  });
});
