import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CodexMirrorImageSkillToggle } from "@/components/oioi/CodexMirrorImageSkillToggle";
import { dispatchImageCapabilityChanged } from "@/components/oioi/imageCapabilitySync";
import { ProviderCard } from "@/components/providers/ProviderCard";
import { OIOI_MANAGED_PROVIDER_ID } from "@/components/providers/codexModeDisplay";
import type { BuiltinSkillInfo, InstalledSkill } from "@/lib/api/skills";
import { CODEX_OFFICIAL_PROVIDER_ID } from "@/utils/providerCapabilities";
import type { Provider } from "@/types";
import { createTestQueryClient } from "../utils/testQueryClient";

const mocks = vi.hoisted(() => ({
  getBuiltin: vi.fn<() => Promise<BuiltinSkillInfo[]>>(),
  installBuiltin:
    vi.fn<(id: string, currentApp: string) => Promise<InstalledSkill>>(),
  toggleApp:
    vi.fn<(id: string, app: string, enabled: boolean) => Promise<boolean>>(),
  toggleMcpApp:
    vi.fn<(serverId: string, app: string, enabled: boolean) => Promise<void>>(),
  toastSuccess: vi.fn<(msg: string) => void>(),
  toastError: vi.fn<(msg: string) => void>(),
}));

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) =>
        options && "name" in options ? `${key}:${options.name}` : key,
      i18n: { language: "zh", resolvedLanguage: "zh" },
    }),
  };
});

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
  },
}));

vi.mock("@/components/providers/ProviderCardActions", () => ({
  ProviderCardActions: () => null,
}));
vi.mock("@/components/ProviderIcon", () => ({ ProviderIcon: () => null }));
vi.mock("@/components/UsageFooter", () => ({ default: () => null }));
vi.mock("@/components/SubscriptionQuotaFooter", () => ({
  default: () => null,
}));
vi.mock("@/components/CopilotQuotaFooter", () => ({ default: () => null }));
vi.mock("@/components/CodexOauthQuotaFooter", () => ({ default: () => null }));
vi.mock("@/components/XaiOauthQuotaFooter", () => ({ default: () => null }));
vi.mock("@/lib/query/failover", () => ({
  useProviderHealth: () => ({ data: undefined }),
}));
vi.mock("@/lib/query/queries", () => ({
  useUsageQuery: () => ({ data: undefined }),
}));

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
    mcpEnabledInCodex: false,
    updateAvailable: false,
    ...overrides,
  };
}

const mirrorProvider: Provider = {
  id: OIOI_MANAGED_PROVIDER_ID,
  name: "OiOi Codex",
  category: "third_party",
  settingsConfig: {
    auth: { OPENAI_API_KEY: "sk-test" },
    config: "",
  },
};

const officialProvider: Provider = {
  id: CODEX_OFFICIAL_PROVIDER_ID,
  name: "OpenAI Official",
  category: "official",
  settingsConfig: {
    auth: {},
    config: "",
  },
};

describe("CodexMirrorImageSkillToggle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getBuiltin.mockResolvedValue([makeBuiltinImageSkill()]);
    mocks.installBuiltin.mockResolvedValue({
      id: "builtin:chatgpt-image",
      name: "chatgpt-image",
      description: "Generate images",
      directory: "chatgpt-image",
      installedAt: 0,
      apps: { claude: false, codex: true, gemini: false },
    } as InstalledSkill);
    mocks.toggleApp.mockResolvedValue(true);
    mocks.toggleMcpApp.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
  });

  it("renders synced with built-in status and toggles Codex enablement off", async () => {
    const onSkillsMutated = vi.fn();
    render(<CodexMirrorImageSkillToggle onSkillsMutated={onSkillsMutated} />);

    const toggle = await screen.findByRole("switch", {
      name: "oioiAccount.imageSkillLabel",
    });
    await waitFor(() => {
      expect(toggle).toHaveAttribute("aria-checked", "true");
    });

    mocks.getBuiltin.mockResolvedValue([
      makeBuiltinImageSkill({ enabledInCodex: false }),
    ]);
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(mocks.toggleApp).toHaveBeenCalledWith(
        "builtin:chatgpt-image",
        "codex",
        false,
      );
      expect(toggle).toHaveAttribute("aria-checked", "false");
    });
    expect(mocks.installBuiltin).not.toHaveBeenCalled();
    expect(onSkillsMutated).toHaveBeenCalledTimes(1);
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "oioiAccount.imageSkillDisabledToast",
    );
  });

  it("installs and enables built-in chatgpt-image skill when turned on from uninstalled state", async () => {
    const onSkillsMutated = vi.fn();
    mocks.getBuiltin.mockResolvedValue([
      makeBuiltinImageSkill({
        installed: false,
        installedId: undefined,
        enabledInCodex: false,
      }),
    ]);

    render(<CodexMirrorImageSkillToggle onSkillsMutated={onSkillsMutated} />);

    const toggle = await screen.findByRole("switch", {
      name: "oioiAccount.imageSkillLabel",
    });
    expect(toggle).toHaveAttribute("aria-checked", "false");

    mocks.getBuiltin.mockResolvedValue([
      makeBuiltinImageSkill({
        installed: true,
        installedId: "builtin:chatgpt-image",
        enabledInCodex: true,
      }),
    ]);
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(mocks.installBuiltin).toHaveBeenCalledWith(
        "builtin:chatgpt-image",
        "codex",
      );
      expect(toggle).toHaveAttribute("aria-checked", "true");
    });
    expect(mocks.toggleApp).not.toHaveBeenCalled();
    expect(onSkillsMutated).toHaveBeenCalledTimes(1);
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "oioiAccount.imageSkillEnabledToast",
    );
  });

  it("uses toggleApp instead of overwriting when enabling a non-builtin custom chatgpt-image skill", async () => {
    const onSkillsMutated = vi.fn();
    mocks.getBuiltin.mockResolvedValue([
      makeBuiltinImageSkill({
        installed: true,
        installedId: "custom:chatgpt-image",
        enabledInCodex: false,
      }),
    ]);

    render(<CodexMirrorImageSkillToggle onSkillsMutated={onSkillsMutated} />);

    const toggle = await screen.findByRole("switch", {
      name: "oioiAccount.imageSkillLabel",
    });
    expect(toggle).toHaveAttribute("aria-checked", "false");

    mocks.getBuiltin.mockResolvedValue([
      makeBuiltinImageSkill({
        installed: true,
        installedId: "custom:chatgpt-image",
        enabledInCodex: true,
      }),
    ]);
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(mocks.toggleApp).toHaveBeenCalledWith(
        "custom:chatgpt-image",
        "codex",
        true,
      );
      expect(toggle).toHaveAttribute("aria-checked", "true");
    });
    expect(mocks.installBuiltin).not.toHaveBeenCalled();
    expect(onSkillsMutated).toHaveBeenCalledTimes(1);
  });

  it("rolls back switch state and shows error toast when mutation fails", async () => {
    const onSkillsMutated = vi.fn();
    mocks.getBuiltin.mockResolvedValue([
      makeBuiltinImageSkill({
        installed: false,
        installedId: undefined,
        enabledInCodex: false,
      }),
    ]);
    mocks.installBuiltin.mockRejectedValue(new Error("disk full"));

    render(<CodexMirrorImageSkillToggle onSkillsMutated={onSkillsMutated} />);

    const toggle = await screen.findByRole("switch", {
      name: "oioiAccount.imageSkillLabel",
    });
    expect(toggle).toHaveAttribute("aria-checked", "false");

    fireEvent.click(toggle);

    await waitFor(() => {
      expect(mocks.toastError).toHaveBeenCalledWith("disk full");
    });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(onSkillsMutated).not.toHaveBeenCalled();
  });

  it("shows enabled when only oioi_image MCP is active (skill uninstalled) and disables MCP directly", async () => {
    const onSkillsMutated = vi.fn();
    mocks.getBuiltin.mockResolvedValue([
      makeBuiltinImageSkill({
        installed: false,
        installedId: undefined,
        enabledInCodex: false,
        mcpEnabledInCodex: true,
      }),
    ]);

    render(<CodexMirrorImageSkillToggle onSkillsMutated={onSkillsMutated} />);

    const toggle = await screen.findByRole("switch", {
      name: "oioiAccount.imageSkillLabel",
    });
    await waitFor(() => {
      expect(toggle).toHaveAttribute("aria-checked", "true");
    });

    mocks.getBuiltin.mockResolvedValue([
      makeBuiltinImageSkill({
        installed: false,
        installedId: undefined,
        enabledInCodex: false,
        mcpEnabledInCodex: false,
      }),
    ]);
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(mocks.toggleMcpApp).toHaveBeenCalledWith(
        "oioi_image",
        "codex",
        false,
      );
      expect(toggle).toHaveAttribute("aria-checked", "false");
    });
    expect(mocks.toggleApp).not.toHaveBeenCalled();
    expect(onSkillsMutated).toHaveBeenCalledTimes(1);
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "oioiAccount.imageSkillDisabledToast",
    );
  });

  it("shows enabled when skill is installed-off but oioi_image MCP is enabled, and disables via skillsApi.toggleApp", async () => {
    const onSkillsMutated = vi.fn();
    mocks.getBuiltin.mockResolvedValue([
      makeBuiltinImageSkill({
        installed: true,
        installedId: "builtin:chatgpt-image",
        enabledInCodex: false,
        mcpEnabledInCodex: true,
      }),
    ]);

    render(<CodexMirrorImageSkillToggle onSkillsMutated={onSkillsMutated} />);

    const toggle = await screen.findByRole("switch", {
      name: "oioiAccount.imageSkillLabel",
    });
    await waitFor(() => {
      expect(toggle).toHaveAttribute("aria-checked", "true");
    });

    mocks.getBuiltin.mockResolvedValue([
      makeBuiltinImageSkill({
        installed: true,
        installedId: "builtin:chatgpt-image",
        enabledInCodex: false,
        mcpEnabledInCodex: false,
      }),
    ]);
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(mocks.toggleApp).toHaveBeenCalledWith(
        "builtin:chatgpt-image",
        "codex",
        false,
      );
      expect(toggle).toHaveAttribute("aria-checked", "false");
    });
    expect(mocks.toggleMcpApp).not.toHaveBeenCalled();
    expect(onSkillsMutated).toHaveBeenCalledTimes(1);
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "oioiAccount.imageSkillDisabledToast",
    );
  });

  it("syncs switch state immediately when IMAGE_CAPABILITY_CHANGED_EVENT fires", async () => {
    mocks.getBuiltin.mockResolvedValue([
      makeBuiltinImageSkill({
        installed: true,
        enabledInCodex: true,
        mcpEnabledInCodex: true,
      }),
    ]);

    render(<CodexMirrorImageSkillToggle />);

    const toggle = await screen.findByRole("switch", {
      name: "oioiAccount.imageSkillLabel",
    });
    await waitFor(() => {
      expect(toggle).toHaveAttribute("aria-checked", "true");
    });

    act(() => {
      dispatchImageCapabilityChanged(
        makeBuiltinImageSkill({
          installed: true,
          enabledInCodex: false,
          mcpEnabledInCodex: false,
        }),
      );
    });
    expect(toggle).toHaveAttribute("aria-checked", "false");

    act(() => {
      dispatchImageCapabilityChanged(
        makeBuiltinImageSkill({
          installed: true,
          enabledInCodex: true,
          mcpEnabledInCodex: true,
        }),
      );
    });
    expect(toggle).toHaveAttribute("aria-checked", "true");
  });

  it("mounts only inside the Codex mirror card next to edit button without triggering card switch", async () => {
    const onSwitchMirror = vi.fn();
    const queryClient = createTestQueryClient();
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <ProviderCard
          provider={mirrorProvider}
          appId="codex"
          isCurrent={false}
          oioiVisual={true}
          presentation={{
            chips: [],
            buttons: [
              {
                key: "switch",
                label: "切换",
                onClick: onSwitchMirror,
              },
            ],
          }}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onConfigureUsage={vi.fn()}
          onOpenWebsite={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const toggle = await screen.findByRole("switch", {
      name: "oioiAccount.imageSkillLabel",
    });
    const editButton = screen.getByRole("button", {
      name: /providerCard\.action\.edit:/,
    });
    expect(toggle.compareDocumentPosition(editButton)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );

    await waitFor(() => {
      expect(toggle).toHaveAttribute("aria-checked", "true");
    });
    mocks.getBuiltin.mockResolvedValue([
      makeBuiltinImageSkill({ enabledInCodex: false }),
    ]);
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(mocks.toggleApp).toHaveBeenCalledWith(
        "builtin:chatgpt-image",
        "codex",
        false,
      );
    });
    expect(onSwitchMirror).not.toHaveBeenCalled();

    rerender(
      <QueryClientProvider client={queryClient}>
        <ProviderCard
          provider={officialProvider}
          appId="codex"
          isCurrent={false}
          oioiVisual={true}
          presentation={{
            chips: [],
            buttons: [
              {
                key: "switch",
                label: "切换",
                onClick: vi.fn(),
              },
            ],
          }}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onConfigureUsage={vi.fn()}
          onOpenWebsite={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(
      screen.queryByRole("switch", { name: "oioiAccount.imageSkillLabel" }),
    ).not.toBeInTheDocument();
  });
});
