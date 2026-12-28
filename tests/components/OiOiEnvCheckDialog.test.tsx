import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OiOiEnvCheckDialog } from "@/components/oioi/OiOiEnvCheckDialog";
import type {
  OiOiConnectivityCheckView,
  OiOiDesktopInstallerDownloadResult,
  OiOiDesktopInstallerInfo,
  OiOiEnvironmentCheckView,
} from "@/lib/api/oioiAccount";

const mocks = vi.hoisted(() => ({
  listen: vi.fn(async () => () => {}),
  checkEnvironment: vi.fn<() => Promise<OiOiEnvironmentCheckView>>(),
  getDesktopInstallerInfo: vi.fn<() => Promise<OiOiDesktopInstallerInfo>>(),
  downloadDesktopInstaller:
    vi.fn<() => Promise<OiOiDesktopInstallerDownloadResult>>(),
  testConnectivity: vi.fn<() => Promise<OiOiConnectivityCheckView>>(),
  openDesktopApp: vi.fn(),
  openExternal: vi.fn(async () => {}),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: mocks.listen,
}));

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) => {
        if (options && "version" in options) return `${key}:${options.version}`;
        if (options && "latency" in options) return `${key}:${options.latency}`;
        if (options && "path" in options) return `${key}:${options.path}`;
        if (options && "count" in options) return `${key}:${options.count}`;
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
  DESKTOP_INSTALLER_PROGRESS_EVENT: "oioi-desktop-installer-progress",
  oioiAccountApi: {
    checkEnvironment: mocks.checkEnvironment,
    getDesktopInstallerInfo: mocks.getDesktopInstallerInfo,
    downloadDesktopInstaller: mocks.downloadDesktopInstaller,
    testConnectivity: mocks.testConnectivity,
    openDesktopApp: mocks.openDesktopApp,
  },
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
  },
}));

function makeEnvView(
  overrides: Partial<OiOiEnvironmentCheckView> = {},
): OiOiEnvironmentCheckView {
  return {
    platform: "macos",
    arch: "aarch64",
    node: {
      installed: false,
      meetsMinimum: false,
    },
    npm: {
      installed: false,
    },
    codexCliVersion: null,
    codexConfig: {
      configTomlExists: false,
      configTomlValid: false,
      authJsonExists: false,
      hasApiKey: false,
      maskedApiKey: "",
      isOioiManagedActive: false,
      configPath: "/Users/test/.codex/config.toml",
      authPath: "/Users/test/.codex/auth.json",
    },
    desktopApp: {
      installed: true,
      supported: true,
      appName: "ChatGPT",
      version: "26.1201.41126",
      path: "/Applications/ChatGPT.app",
      hasBundledCodex: true,
    },
    ...overrides,
  };
}

describe("OiOiEnvCheckDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.checkEnvironment.mockResolvedValue(makeEnvView());
    mocks.getDesktopInstallerInfo.mockResolvedValue({
      available: true,
      version: "26.1212.42035",
      size: 582000000,
      fallbackUrl: "https://chatgpt.com/download",
      source: "r2",
    });
    mocks.downloadDesktopInstaller.mockResolvedValue({
      filePath: "/Users/test/Downloads/ChatGPT.dmg",
      filename: "ChatGPT.dmg",
      version: "26.1212.42035",
      size: 582000000,
      sha256: "abc",
      reusedExisting: false,
      opened: true,
    });
    mocks.testConnectivity.mockResolvedValue({
      modelCount: 12,
      oioiService: {
        ok: true,
        statusCode: 200,
        latencyMs: 24,
        target: "https://oioiart.com/api/codex/status",
        detail: "OK",
      },
      newapiGateway: {
        ok: true,
        statusCode: 200,
        latencyMs: 38,
        target: "https://api.oioibot.com/v1/models",
        detail: "OK",
      },
    });
  });

  it("auto-runs both checks and renders the minimal two-card healthy layout without simulation controls", async () => {
    render(
      <OiOiEnvCheckDialog
        open={true}
        onOpenChange={vi.fn()}
        authenticated={true}
        onResyncConfig={vi.fn()}
      />,
    );

    expect(
      await screen.findByText("oioiAccount.envCheckTitle"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("env-check-desktop-card")).toBeInTheDocument();
    expect(screen.getByTestId("env-check-conn-card")).toBeInTheDocument();

    expect(
      await screen.findByText(
        "oioiAccount.envCheckDesktopAppInstalled:26.1201.41126",
      ),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("oioiAccount.envCheckConnOkWithLatency:38"),
    ).toBeInTheDocument();

    expect(mocks.checkEnvironment).toHaveBeenCalledTimes(1);
    expect(mocks.testConnectivity).toHaveBeenCalledTimes(1);

    // 不应再显示旧卡片、副标题或原型模拟按钮
    expect(
      screen.queryByText("oioiAccount.envCheckDesc"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("oioiAccount.envCheckNodeTitle"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("oioiAccount.envCheckConfigTitle"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("oioiAccount.envCheckCliOptionalLabel"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/模拟未安装|一键恢复正常/),
    ).not.toBeInTheDocument();

    // 底部仅在已安装时提供启动按钮，并保留重新检测与我知道了
    expect(
      screen.getByRole("button", { name: "oioiAccount.envCheckOpenChatGPT" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "oioiAccount.envCheckRecheck" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "oioiAccount.envCheckClose" }),
    ).toBeEnabled();
  });

  it("shows missing pill and fast download button on Windows without official/winget/launch buttons", async () => {
    mocks.checkEnvironment.mockResolvedValue(
      makeEnvView({
        platform: "windows",
        desktopApp: {
          installed: false,
          supported: true,
          appName: "ChatGPT",
          hasBundledCodex: false,
        },
      }),
    );

    render(
      <OiOiEnvCheckDialog
        open={true}
        onOpenChange={vi.fn()}
        authenticated={true}
      />,
    );

    expect(
      await screen.findByText("oioiAccount.envCheckDesktopAppMissing"),
    ).toBeInTheDocument();
    const fastDownloadBtn = await screen.findByRole("button", {
      name: "oioiAccount.envCheckFastDownloadChatGPT",
    });
    expect(fastDownloadBtn).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "oioiAccount.envCheckOfficialDownload",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "oioiAccount.envCheckCopyWinget",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "oioiAccount.envCheckOpenChatGPT" }),
    ).not.toBeInTheDocument();

    fireEvent.click(fastDownloadBtn);
    await waitFor(() => {
      expect(mocks.downloadDesktopInstaller).toHaveBeenCalledTimes(1);
    });
  });

  it("shows Intel Mac unsupported hint and hides download button when no installer is available", async () => {
    mocks.checkEnvironment.mockResolvedValue(
      makeEnvView({
        platform: "macos",
        arch: "x86_64",
        desktopApp: {
          installed: false,
          supported: false,
          appName: "ChatGPT",
          hasBundledCodex: false,
        },
      }),
    );
    mocks.getDesktopInstallerInfo.mockResolvedValue({
      available: false,
      fallbackUrl: "https://chatgpt.com/download",
      source: "official",
    });

    render(
      <OiOiEnvCheckDialog
        open={true}
        onOpenChange={vi.fn()}
        authenticated={true}
      />,
    );

    expect(
      await screen.findByText("oioiAccount.envCheckDesktopAppMissing"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("oioiAccount.envCheckIntelMacUnsupported"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "oioiAccount.envCheckFastDownloadChatGPT",
      }),
    ).not.toBeInTheDocument();
  });

  it("shows abnormal connectivity pill, sanitizes upstream details, and supports manual recheck", async () => {
    mocks.testConnectivity.mockResolvedValue({
      modelCount: 0,
      oioiService: {
        ok: false,
        statusCode: 429,
        latencyMs: 120,
        target: "https://oioiart.com/api/codex/status",
        detail: "签发托管访问令牌失败: new-api error (status 429): HTTP 429",
      },
      newapiGateway: {
        ok: false,
        statusCode: 502,
        latencyMs: 310,
        target: "https://api.oioibot.com/v1/models",
        detail: "无法连接 https://api.oioibot.com/v1/models（New API 异常）",
      },
    });

    render(
      <OiOiEnvCheckDialog
        open={true}
        onOpenChange={vi.fn()}
        authenticated={true}
      />,
    );

    expect(
      await screen.findByText("oioiAccount.envCheckConnAbnormal"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(
        "签发托管访问令牌失败: 服务器错误 (status 429): HTTP 429",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("无法连接 服务器（服务器 异常）"),
    ).toBeInTheDocument();

    const renderedWithoutMockKey = (document.body.textContent ?? "").replace(
      /oioiAccount\.envCheckNewApiGateway/g,
      "",
    );
    expect(renderedWithoutMockKey).not.toMatch(/new[- ]?api/i);
    expect(renderedWithoutMockKey).not.toContain("api.oioibot.com");

    // 点击卡片右侧「立即检测」重新请求 testConnectivity
    const checkNowBtn = screen.getByRole("button", {
      name: "oioiAccount.envCheckConnTestBtn",
    });
    fireEvent.click(checkNowBtn);
    await waitFor(() => {
      expect(mocks.testConnectivity).toHaveBeenCalledTimes(2);
    });

    // 点击底栏「重新检测」同时重新请求 checkEnvironment 与 testConnectivity
    const recheckBtn = screen.getByRole("button", {
      name: "oioiAccount.envCheckRecheck",
    });
    fireEvent.click(recheckBtn);
    await waitFor(() => {
      expect(mocks.checkEnvironment).toHaveBeenCalledTimes(2);
      expect(mocks.testConnectivity).toHaveBeenCalledTimes(3);
    });
  });
});
