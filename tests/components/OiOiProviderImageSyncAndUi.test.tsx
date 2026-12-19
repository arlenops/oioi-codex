import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TopNavHeader } from "@/components/shell/TopNavHeader";
import { ModelsPage } from "@/components/models/ModelsPage";
import {
  IMAGE_CAPABILITY_CHANGED_EVENT,
  syncCodexImageCapabilityForProvider,
} from "@/components/oioi/imageCapabilitySync";
import { sanitizeUpstreamBrandingText } from "@/utils/errorUtils";
import type { OiOiModelPricingView } from "@/lib/api/oioiAccount";
import type { BuiltinSkillInfo } from "@/lib/api/skills";

const mocks = vi.hoisted(() => ({
  getBuiltin: vi.fn<() => Promise<BuiltinSkillInfo[]>>(),
  installBuiltin: vi.fn(async () => ({})),
  toggleSkillApp: vi.fn(async () => true),
  toggleMcpApp: vi.fn(async () => true),
  listModelPricing: vi.fn<() => Promise<OiOiModelPricingView>>(),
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

vi.mock("@/components/theme-provider", () => ({
  useTheme: () => ({
    theme: "light",
    setTheme: vi.fn(),
  }),
}));

vi.mock("@/contexts/UpdateContext", () => ({
  useUpdate: () => ({
    hasUpdate: false,
    updateInfo: null,
  }),
}));

vi.mock("@/hooks/useSidebarStatus", () => ({
  useSidebarStatus: () => ({
    appStatus: () => ({ mode: "direct", alert: false }),
    todayCost: 0,
    todayTokens: 0,
    todayRequests: 0,
    todayHitRate: 0,
    authNeedsAttention: false,
  }),
}));

vi.mock("@/lib/platform", () => ({
  isMac: () => true,
  DRAG_REGION_ATTR: {},
  DRAG_REGION_STYLE: {},
}));

vi.mock("@/lib/api/skills", () => ({
  skillsApi: {
    getBuiltin: mocks.getBuiltin,
    installBuiltin: mocks.installBuiltin,
    toggleApp: mocks.toggleSkillApp,
  },
}));

vi.mock("@/lib/api/mcp", () => ({
  mcpApi: {
    toggleApp: mocks.toggleMcpApp,
  },
}));

vi.mock("@/lib/api/oioiAccount", () => ({
  oioiAccountApi: {
    listModelPricing: mocks.listModelPricing,
    setModel: vi.fn(),
  },
}));

function makeBuiltinSkill(
  overrides: Partial<BuiltinSkillInfo> = {},
): BuiltinSkillInfo {
  return {
    id: "builtin:chatgpt-image",
    directory: "chatgpt-image",
    name: "ChatGPT Image",
    description: "Image generation skill",
    version: "1.0.0",
    model: "gpt-image-1",
    defaultModel: "gpt-image-1",
    contentHash: "hash",
    installed: true,
    installedId: "builtin:chatgpt-image",
    enabledInCodex: true,
    mcpEnabledInCodex: true,
    updateAvailable: false,
    ...overrides,
  };
}

describe("OiOiProviderImageSyncAndUi", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("masks new-api and api.oioibot.com variants cleanly", () => {
    expect(
      sanitizeUpstreamBrandingText(
        "签发托管访问令牌失败: new-api error (status 429): HTTP 429",
      ),
    ).toBe("签发托管访问令牌失败: 服务器错误 (status 429): HTTP 429");
    expect(
      sanitizeUpstreamBrandingText(
        "New API at https://api.oioibot.com/v1/models failed (api.oioibot.com)",
      ),
    ).toBe("服务器 at 服务器 failed (服务器)");
    expect(sanitizeUpstreamBrandingText("newapi error timeout")).toBe(
      "服务器错误 timeout",
    );
    expect(
      sanitizeUpstreamBrandingText("DESKTOP_ZH_UNLOCK_REQUIRED:locked"),
    ).toBe("DESKTOP_ZH_UNLOCK_REQUIRED:locked");
  });

  it("auto-disables image capability for official provider and auto-enables for mirror provider", async () => {
    const events: Event[] = [];
    const listener = (e: Event) => events.push(e);
    window.addEventListener(IMAGE_CAPABILITY_CHANGED_EVENT, listener);

    try {
      mocks.getBuiltin
        .mockResolvedValueOnce([makeBuiltinSkill()])
        .mockResolvedValueOnce([
          makeBuiltinSkill({ enabledInCodex: false, mcpEnabledInCodex: false }),
        ]);

      await syncCodexImageCapabilityForProvider({
        id: "codex-official",
        category: "official",
      });
      expect(mocks.toggleSkillApp).toHaveBeenCalledWith(
        "builtin:chatgpt-image",
        "codex",
        false,
      );
      expect(events).toHaveLength(1);

      mocks.getBuiltin
        .mockResolvedValueOnce([
          makeBuiltinSkill({ enabledInCodex: false, mcpEnabledInCodex: false }),
        ])
        .mockResolvedValueOnce([makeBuiltinSkill()]);

      await syncCodexImageCapabilityForProvider({
        id: "oioi-managed",
        category: "custom",
      });
      expect(mocks.installBuiltin).toHaveBeenCalledWith(
        "builtin:chatgpt-image",
        "codex",
      );
      expect(events).toHaveLength(2);

      // Custom third-party providers should not force-change image capability
      await syncCodexImageCapabilityForProvider({
        id: "third-party-1",
        category: "custom",
      });
      expect(events).toHaveLength(2);
    } finally {
      window.removeEventListener(IMAGE_CAPABILITY_CHANGED_EVENT, listener);
    }
  });

  it("centers TopNavHeader pill navigation bar horizontally", () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    qc.setQueryDefaults(["settings"], { staleTime: Infinity });
    qc.setQueryData(["settings"], {});

    render(
      <QueryClientProvider client={qc}>
        <TopNavHeader
          view="providers"
          onSelectStart={vi.fn()}
          onSelectPage={vi.fn()}
          onConnectionStatusSlot={vi.fn()}
          searchOpen={false}
          onSearchOpenChange={vi.fn()}
          searchTerm=""
          onSearchTermChange={vi.fn()}
          onAddProvider={vi.fn()}
          showAdvancedModes={false}
          onToggleAdvancedModes={vi.fn()}
          onOpenConfigDir={vi.fn()}
          onOpenUpdate={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const nav = screen.getByRole("navigation", { name: "oioiShell.navLabel" });
    expect(nav.className).toContain("mx-auto");
    expect(nav.parentElement?.className).toContain("flex");
    expect(nav.parentElement?.className).toContain("overflow-x-auto");
  });

  it("omits api.oioibot.com host text and external pricing button in ModelsPage", async () => {
    mocks.listModelPricing.mockRejectedValue(
      new Error("获取模型价格失败: https://api.oioibot.com/api/pricing"),
    );

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={qc}>
        <ModelsPage />
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText(
        "获取模型价格失败: 服务器",
        {},
        { timeout: 3500 },
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /modelsPage\.openWebPricing/ }),
    ).toBeNull();
    expect(document.body.textContent).not.toContain("api.oioibot.com");
  });
});
