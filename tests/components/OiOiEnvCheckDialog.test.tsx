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
        if (options && "path" in options) return `${key}:${options.path}`;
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
  });

  it("renders only client installation and connectivity sections without CLI row, subtitle, or Node/config cards", async () => {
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
    expect(
      screen.getByText("oioiAccount.envCheckDesktopAppTitle"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("oioiAccount.envCheckConnTitle"),
    ).toBeInTheDocument();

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
      screen.queryByText("oioiAccount.envCheckCodexTitle"),
    ).not.toBeInTheDocument();

    await waitFor(() => {
      expect(
        screen.getByText("oioiAccount.envCheckFooterReadyDesktop"),
      ).toBeInTheDocument();
    });

    const footerOpenButtons = screen.getAllByRole("button", {
      name: "oioiAccount.envCheckOpenChatGPT",
    });
    expect(footerOpenButtons.length).toBeGreaterThan(0);
    for (const button of footerOpenButtons) {
      expect(button).toBeEnabled();
    }
  });

  it("shows only fast download button when client is not installed (no official download or winget button)", async () => {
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
      screen.queryByText("oioiAccount.envCheckCliOptionalLabel"),
    ).not.toBeInTheDocument();

    fireEvent.click(fastDownloadBtn);
    await waitFor(() => {
      expect(mocks.downloadDesktopInstaller).toHaveBeenCalledTimes(1);
    });
  });

  it("sanitizes new-api and api.oioibot.com from connectivity details", async () => {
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

    await screen.findByText("oioiAccount.envCheckConnTitle");
    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.envCheckConnTestBtn" }),
    );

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
  });
});
