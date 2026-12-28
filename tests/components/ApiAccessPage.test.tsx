import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiAccessPage,
  resetApiKeyNoticeAckForTests,
} from "@/components/oioi/ApiAccessPage";
import { API_KEY_NOTICE_COUNTDOWN_SECONDS } from "@/components/oioi/OiOiApiKeyNoticeDialog";
import type { OiOiStatusView } from "@/lib/api/oioiAccount";
import type { Provider } from "@/types";

const mocks = vi.hoisted(() => ({
  getAllProviders:
    vi.fn<(appId: string) => Promise<Record<string, Provider>>>(),
  status: vi.fn<() => Promise<OiOiStatusView>>(),
  bootstrap: vi.fn(),
  copyText: vi.fn<(text: string) => Promise<void>>(),
  toastSuccess: vi.fn<(msg: string) => void>(),
  toastError: vi.fn<(msg: string) => void>(),
}));

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) => {
        if (!options) return key;
        const pairs = Object.entries(options)
          .map(([k, v]) => `${k}=${String(v)}`)
          .join(",");
        return pairs ? `${key}:${pairs}` : key;
      },
      i18n: {
        language: "zh",
        resolvedLanguage: "zh",
      },
    }),
  };
});

vi.mock("@/lib/api/providers", () => ({
  providersApi: {
    getAll: mocks.getAllProviders,
  },
}));

vi.mock("@/lib/api/oioiAccount", () => ({
  oioiAccountApi: {
    status: mocks.status,
    bootstrap: mocks.bootstrap,
  },
}));

vi.mock("@/lib/clipboard", () => ({
  copyText: mocks.copyText,
}));

vi.mock("@/lib/toast", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
  },
}));

const REAL_KEY = "sk-oioi-1234567890abcdef1234567890abcd";

function makeManagedProvider(
  overrides: Partial<Provider> = {},
): Record<string, Provider> {
  return {
    "oioi-managed": {
      id: "oioi-managed",
      name: "OiOi Managed",
      websiteUrl: "https://gateway.oioitest.com",
      createdAt: 1765683000,
      settingsConfig: {
        auth: {
          OPENAI_API_KEY: REAL_KEY,
        },
        config: [
          'model = "gpt-6-sol"',
          "",
          "[model_providers.custom]",
          'base_url = "http://127.0.0.1:15721/v1"',
        ].join("\n"),
      },
      ...overrides,
    },
  };
}

function makeStatus(): OiOiStatusView {
  return {
    origin: "https://oioiart.com",
    account: {
      id: 1,
      oioiUserId: 10,
      newapiUserId: 20,
      newapiUsername: "cdx_u10",
      currentGroup: "codex-ext",
      activeTokenId: 1,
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
    groups: [
      { id: "default", label: "默认组", ratio: "1.0x" },
      { id: "codex-ext", label: "拓展组", ratio: "1.5x" },
    ],
  };
}

describe("ApiAccessPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetApiKeyNoticeAckForTests();
    mocks.getAllProviders.mockResolvedValue(makeManagedProvider());
    mocks.status.mockResolvedValue(makeStatus());
    mocks.bootstrap.mockResolvedValue({});
    mocks.copyText.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
  });

  it("renders login prompt when unauthenticated", () => {
    const onRequestLogin = vi.fn();
    render(
      <ApiAccessPage
        authenticated={false}
        onRequestLogin={onRequestLogin}
        onOpenModels={vi.fn()}
      />,
    );

    const scrollContainer = document.getElementById("main-content");
    expect(scrollContainer).toHaveClass("overflow-y-auto", "min-h-0", "flex-1");
    expect(screen.getByTestId("api-login-required-card")).toBeInTheDocument();
    expect(mocks.getAllProviders).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "oioiApi.loginNowBtn" }),
    );
    expect(onRequestLogin).toHaveBeenCalledTimes(1);
  });

  it("loads managed key masked by default, ignores loopback base_url, and copies endpoints", async () => {
    render(
      <ApiAccessPage
        authenticated={true}
        onRequestLogin={vi.fn()}
        onOpenModels={vi.fn()}
      />,
    );

    const keyValue = await screen.findByTestId("api-key-value");
    const scrollContainer = document.getElementById("main-content");
    expect(scrollContainer).toHaveClass("overflow-y-auto", "min-h-0", "flex-1");
    expect(keyValue.textContent).not.toBe(REAL_KEY);
    expect(keyValue.textContent).toContain("sk-oioi-");
    expect(keyValue.textContent).toContain("abcd");

    expect(screen.getByTestId("api-base-url-value").textContent).toBe(
      "https://gateway.oioitest.com",
    );
    expect(screen.getByText("拓展组 · 1.5x")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("api-base-url-copy-btn"));
    await waitFor(() => {
      expect(mocks.copyText).toHaveBeenCalledWith(
        "https://gateway.oioitest.com",
      );
    });

    fireEvent.click(
      screen.getByRole("button", { name: /\/v1\/chat\/completions/ }),
    );
    await waitFor(() => {
      expect(mocks.copyText).toHaveBeenCalledWith(
        "https://gateway.oioitest.com/v1/chat/completions",
      );
    });
  });

  it("gates first reveal behind 5s notice dialog and remembers session acknowledgement for copy", async () => {
    render(
      <ApiAccessPage
        authenticated={true}
        onRequestLogin={vi.fn()}
        onOpenModels={vi.fn()}
      />,
    );

    await screen.findByTestId("api-key-value");

    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByTestId("api-key-reveal-btn"));
      const dialog = screen.getByTestId("api-key-notice-dialog");
      expect(dialog).toBeInTheDocument();

      const confirmBtn = screen.getByTestId("api-key-notice-confirm-btn");
      expect(confirmBtn).toBeDisabled();
      expect(confirmBtn.textContent).toBe(
        `oioiApi.noticeCountdownBtn:seconds=${API_KEY_NOTICE_COUNTDOWN_SECONDS}`,
      );

      act(() => {
        vi.advanceTimersByTime(4000);
      });
      expect(confirmBtn).toBeDisabled();
      expect(confirmBtn.textContent).toBe(
        "oioiApi.noticeCountdownBtn:seconds=1",
      );

      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(confirmBtn).not.toBeDisabled();
      expect(confirmBtn.textContent).toBe("oioiApi.noticeConfirmBtn");

      fireEvent.click(confirmBtn);
    } finally {
      vi.useRealTimers();
    }

    expect(screen.queryByTestId("api-key-notice-dialog")).toBeNull();
    expect(screen.getByTestId("api-key-value").textContent).toBe(REAL_KEY);

    // 同一会话内再次点击复制不再弹出 5 秒须知，直接复制完整密钥
    fireEvent.click(screen.getByTestId("api-key-copy-btn"));
    expect(screen.queryByTestId("api-key-notice-dialog")).toBeNull();
    await waitFor(() => {
      expect(mocks.copyText).toHaveBeenCalledWith(REAL_KEY);
    });
  });

  it("switches snippet formats, toggles image sub-language, embeds real key, and opens models tab", async () => {
    const onOpenModels = vi.fn();
    render(
      <ApiAccessPage
        authenticated={true}
        onRequestLogin={vi.fn()}
        onOpenModels={onOpenModels}
      />,
    );

    await screen.findByTestId("api-code-pre");
    expect(screen.getByTestId("api-code-pre").textContent).toContain(
      "sk-oioi-YOUR_API_KEY",
    );

    // 切换至 Python SDK
    fireEvent.click(screen.getByRole("tab", { name: "oioiApi.tabPython" }));
    expect(screen.getByTestId("api-code-pre").textContent).toContain(
      'base_url="https://gateway.oioitest.com/v1"',
    );
    expect(screen.getByTestId("api-code-pre").textContent).toContain(
      'model="gpt-6-sol"',
    );

    // 切换至 GPT 画图 并切换二级 Python
    fireEvent.click(screen.getByRole("tab", { name: "oioiApi.tabGptImage" }));
    expect(screen.getByTestId("api-code-pre").textContent).toContain(
      "/v1/images/generations",
    );
    fireEvent.click(screen.getByRole("button", { name: "Python" }));
    expect(screen.getByTestId("api-code-pre").textContent).toContain(
      "client.images.generate",
    );

    // 提前勾选确认弹窗，验证嵌入真实 Key
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByTestId("api-embed-key-toggle"));
      act(() => {
        vi.advanceTimersByTime(API_KEY_NOTICE_COUNTDOWN_SECONDS * 1000);
      });
      fireEvent.click(screen.getByTestId("api-key-notice-confirm-btn"));
    } finally {
      vi.useRealTimers();
    }
    expect(screen.getByTestId("api-code-pre").textContent).toContain(REAL_KEY);

    // 切换至第三方客户端配置
    fireEvent.click(screen.getByRole("tab", { name: "oioiApi.tabClient" }));
    expect(
      within(
        screen.getByText("oioiApi.clientRowApiKey").parentElement!,
      ).getByText(REAL_KEY),
    ).toBeInTheDocument();

    // 点击可用模型名跳转
    fireEvent.click(
      screen.getByRole("button", { name: /oioiApi\.availableModelsBtn/ }),
    );
    expect(onOpenModels).toHaveBeenCalledTimes(1);
  });

  it("avoids duplicating group label when ratio equals label", async () => {
    const autoStatus = makeStatus();
    autoStatus.account = {
      ...autoStatus.account!,
      currentGroup: "auto",
    };
    autoStatus.groups = [{ id: "auto", label: "auto", ratio: "auto" }];
    mocks.status.mockResolvedValue(autoStatus);

    render(
      <ApiAccessPage
        authenticated={true}
        onRequestLogin={vi.fn()}
        onOpenModels={vi.fn()}
      />,
    );

    await screen.findByTestId("api-key-value");
    expect(screen.getByText("auto")).toBeInTheDocument();
    expect(screen.queryByText("auto · auto")).toBeNull();
  });
});
