import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OiOiEnvCheckDialog } from "@/components/oioi/OiOiEnvCheckDialog";
import type {
  OiOiDesktopInstallerInfo,
  OiOiEnvironmentCheckView,
} from "@/lib/api/oioiAccount";

const mocks = vi.hoisted(() => ({
  listen: vi.fn(async () => () => {}),
  checkEnvironment: vi.fn<() => Promise<OiOiEnvironmentCheckView>>(),
  getDesktopInstallerInfo: vi.fn<() => Promise<OiOiDesktopInstallerInfo>>(),
  testConnectivity: vi.fn(),
  openDesktopApp: vi.fn(),
  getToolVersions: vi.fn(async () => []),
  openTerminal: vi.fn(async () => {}),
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
    testConnectivity: mocks.testConnectivity,
    openDesktopApp: mocks.openDesktopApp,
  },
}));

vi.mock("@/lib/api", () => ({
  settingsApi: {
    getToolVersions: mocks.getToolVersions,
    openExternal: vi.fn(async () => {}),
  },
  providersApi: {
    openTerminal: mocks.openTerminal,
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
    mocks.listen.mockClear();
    mocks.checkEnvironment.mockResolvedValue(makeEnvView());
    mocks.getDesktopInstallerInfo.mockResolvedValue({
      available: false,
      fallbackUrl: "https://chatgpt.com/download",
      source: "official",
    });
    mocks.getToolVersions.mockResolvedValue([]);
  });

  it("renders only client installation and connectivity sections without subtitle or Node/config cards", async () => {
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
});
