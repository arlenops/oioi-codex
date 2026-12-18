import { type ReactNode } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OiOiAuthGateScreen } from "@/components/oioi/OiOiAuthGateScreen";
import { clearOiOiModelSyncContext } from "@/components/oioi/oioiModelPlazaSync";
import type {
  OiOiBootstrapView,
  OiOiModelPricingView,
  OiOiSaveModelConfigRequest,
  OiOiSaveModelConfigView,
} from "@/lib/api/oioiAccount";
import type { Provider } from "@/types";

const mocks = vi.hoisted(() => ({
  login: vi.fn<() => Promise<OiOiBootstrapView>>(),
  cancelLogin: vi.fn<() => Promise<boolean>>(),
  reopenLogin: vi.fn<() => Promise<boolean>>(),
  listModelPricing: vi.fn<() => Promise<OiOiModelPricingView>>(),
  saveModelConfig:
    vi.fn<
      (request: OiOiSaveModelConfigRequest) => Promise<OiOiSaveModelConfigView>
    >(),
  getAllProviders: vi.fn<(app: string) => Promise<Record<string, Provider>>>(),
  getAppMode:
    vi.fn<(app: string) => Promise<{ mode: "direct" | "route" | "stack" }>>(),
  toastSuccess: vi.fn<(msg: string) => void>(),
  toastError: vi.fn<(msg: string) => void>(),
  toastInfo: vi.fn<(msg: string) => void>(),
}));

vi.mock("@tauri-apps/api/app", () => ({
  getVersion: vi.fn(async () => "0.4.35"),
}));

vi.mock("@/components/theme-provider", () => ({
  ThemeProvider: ({ children }: { children: ReactNode }) => children,
  useTheme: () => ({
    theme: "light",
    setTheme: vi.fn(),
  }),
}));

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) => {
        if (options && "version" in options) return `${key}:${options.version}`;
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
  OIOI_LOGIN_CANCELLED_CODE: "OIOI_LOGIN_CANCELLED",
  OIOI_ORIGIN_PRESETS: [{ label: "prod", value: "https://oioiart.com" }],
  oioiAccountApi: {
    login: mocks.login,
    cancelLogin: mocks.cancelLogin,
    reopenLogin: mocks.reopenLogin,
    listModelPricing: mocks.listModelPricing,
    saveModelConfig: mocks.saveModelConfig,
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

vi.mock("@/lib/toast", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    info: mocks.toastInfo,
  },
}));

vi.mock("@/components/oioi/OiOiEnvCheckDialog", () => ({
  OiOiEnvCheckDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="oioi-env-check-dialog" /> : null,
}));

function makeBootstrap(): OiOiBootstrapView {
  return {
    origin: "https://oioiart.com",
    user: {
      id: 30,
      username: "admin",
      displayName: "管理员",
      role: "admin",
    },
    account: {
      id: 1,
      oioiUserId: 30,
      newapiUserId: 30,
      newapiUsername: "cdx_u1",
      currentGroup: "auto",
      activeTokenId: 10,
      status: "active",
    },
    balance: {
      remainingUsd: 10,
      usedUsd: 0,
      totalUsd: 10,
      quotaUnits: 5000000,
      usedQuotaUnits: 0,
      quotaPerUnit: 500000,
    },
    subscription: null,
    desktopZhEntitlement: {
      featureCode: "desktop_zh_launch",
      paywallEnabled: false,
      unlocked: true,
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
    models: ["gpt-6-sol", "gpt-6.3-astra"],
    maskedApiKey: "sk-***1234",
    configReady: true,
  };
}

function renderAuthGate(
  props: Partial<React.ComponentProps<typeof OiOiAuthGateScreen>> = {},
) {
  const onAuthenticated = props.onAuthenticated ?? vi.fn();
  return render(
    <OiOiAuthGateScreen
      checkingSession={false}
      onAuthenticated={onAuthenticated}
      {...props}
    />,
  );
}

describe("OiOiAuthGateScreen", () => {
  beforeEach(() => {
    clearOiOiModelSyncContext();
    mocks.login.mockReset();
    mocks.cancelLogin.mockResolvedValue(true);
    mocks.reopenLogin.mockResolvedValue(true);
    mocks.listModelPricing.mockResolvedValue({
      siteUrl: "https://api.oioibot.com",
      pricingUrl: "https://api.oioibot.com/pricing",
      fetchedAt: 1734439000,
      quotaPerUnit: 500000,
      usdExchangeRate: 7.2,
      quotaDisplayType: "USD",
      managedProviderReady: true,
      autoGroups: ["auto"],
      groupRatio: { auto: 1 },
      usableGroup: { auto: "auto" },
      vendors: [],
      supportedEndpoint: {},
      recommendedOrder: ["gpt-6-sol", "gpt-6.3-astra"],
      requestOrder: [],
      tokenOrder: [],
      models: [
        {
          modelName: "gpt-6-sol",
          description: "",
          icon: "",
          quotaType: 0,
          modelRatio: 1,
          modelPrice: 0,
          completionRatio: 1,
          ownerBy: "openai",
          enableGroups: ["auto"],
          supportedEndpointTypes: ["openai-response"],
          tags: [],
        },
        {
          modelName: "gpt-6.3-astra",
          description: "",
          icon: "",
          quotaType: 0,
          modelRatio: 1,
          modelPrice: 0,
          completionRatio: 1,
          ownerBy: "openai",
          enableGroups: ["auto"],
          supportedEndpointTypes: ["openai-response"],
          tags: [],
        },
      ],
    });
    mocks.saveModelConfig.mockResolvedValue({
      currentModel: "gpt-6-sol",
      catalogModels: ["gpt-6-sol", "gpt-6.3-astra"],
      mode: "direct",
      routingAutoEnabled: false,
      routingExited: false,
      catalogChanged: true,
    });
    mocks.getAllProviders.mockResolvedValue({
      "oioi-managed": {
        id: "oioi-managed",
        name: "OiOi Codex",
        settingsConfig: {
          config: 'model = "gpt-6-sol"\n',
        },
      } as Provider,
    });
    mocks.getAppMode.mockResolvedValue({ mode: "direct" });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("shows checking-session banner while verifying stored session", async () => {
    renderAuthGate({ checkingSession: true });

    expect(screen.getByText("oioiAuthGate.statusChecking")).toBeInTheDocument();
    expect(screen.getByText("oioiAccount.checkingSession")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "oioiAuthGate.loginCta" }),
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByText("v0.4.35")).toBeInTheDocument(),
    );
  });

  it("transitions to waiting state, supports reopening and cancelling OAuth without error banner", async () => {
    let rejectLogin!: (reason?: unknown) => void;
    mocks.login.mockImplementation(
      () =>
        new Promise<OiOiBootstrapView>((_resolve, reject) => {
          rejectLogin = reject;
        }),
    );

    renderAuthGate();

    const loginBtn = screen.getByRole("button", {
      name: "oioiAuthGate.loginCta",
    });
    fireEvent.click(loginBtn);

    expect(screen.getByText("oioiAuthGate.statusWaiting")).toBeInTheDocument();
    expect(screen.getByText("oioiAuthGate.waitingBanner")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAuthGate.reopenAuthButton" }),
    );
    await waitFor(() => expect(mocks.reopenLogin).toHaveBeenCalledTimes(1));

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "oioiAuthGate.cancelAuthButton" }),
      );
      rejectLogin(new Error("OIOI_LOGIN_CANCELLED"));
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "oioiAuthGate.loginCta" }),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it("syncs Model Plaza after OAuth completes and invokes onAuthenticated", async () => {
    const bootstrap = makeBootstrap();
    mocks.login.mockResolvedValueOnce(bootstrap);
    const onAuthenticated = vi.fn();

    renderAuthGate({ onAuthenticated });

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "oioiAuthGate.loginCta" }),
      );
      await Promise.resolve();
    });

    await waitFor(() => expect(onAuthenticated).toHaveBeenCalledTimes(1));
    expect(onAuthenticated).toHaveBeenCalledWith(bootstrap);
    expect(mocks.saveModelConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        preserveActiveProvider: false,
      }),
    );
  });
});
