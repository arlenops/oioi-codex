import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  TopNavHeader,
  type TopNavHeaderProps,
} from "@/components/shell/TopNavHeader";
import { createTestQueryClient } from "../../utils/testQueryClient";

const mocks = vi.hoisted(() => ({
  theme: "light" as "light" | "dark" | "system",
  setTheme: vi.fn(),
  hasUpdate: false,
  todayCost: 32.98,
  mac: true,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { resolvedLanguage: "zh" },
  }),
}));

vi.mock("@/components/theme-provider", () => ({
  useTheme: () => ({
    theme: mocks.theme,
    setTheme: mocks.setTheme,
  }),
}));

vi.mock("@/contexts/UpdateContext", () => ({
  useUpdate: () => ({
    hasUpdate: mocks.hasUpdate,
    updateInfo: null,
  }),
}));

vi.mock("@/hooks/useSidebarStatus", () => ({
  useSidebarStatus: () => ({
    appStatus: () => ({ mode: "direct", alert: false }),
    todayCost: mocks.todayCost,
    todayTokens: 0,
    todayRequests: 0,
    todayHitRate: 0,
    authNeedsAttention: false,
  }),
}));

vi.mock("@/lib/platform", () => ({
  isMac: () => mocks.mac,
  DRAG_REGION_ATTR: {},
  DRAG_REGION_STYLE: {},
}));

function renderHeader(overrides: Partial<TopNavHeaderProps> = {}) {
  const client = createTestQueryClient();
  client.setQueryDefaults(["settings"], { staleTime: Infinity });
  client.setQueryData(["settings"], {});

  const props: TopNavHeaderProps = {
    view: "providers",
    onSelectStart: vi.fn(),
    onSelectPage: vi.fn(),
    onConnectionStatusSlot: vi.fn(),
    searchOpen: false,
    onSearchOpenChange: vi.fn(),
    searchTerm: "",
    onSearchTermChange: vi.fn(),
    onAddProvider: vi.fn(),
    showAdvancedModes: false,
    onToggleAdvancedModes: vi.fn(),
    onOpenConfigDir: vi.fn(),
    onOpenUpdate: vi.fn(),
    ...overrides,
  };

  render(
    <QueryClientProvider client={client}>
      <TopNavHeader {...props} />
    </QueryClientProvider>,
  );

  return props;
}

describe("TopNavHeader", () => {
  beforeEach(() => {
    mocks.theme = "light";
    mocks.setTheme.mockClear();
    mocks.hasUpdate = false;
    mocks.todayCost = 32.98;
    mocks.mac = true;
  });

  it("renders all 9 horizontal navigation sections and today's usage badge", () => {
    renderHeader();

    expect(screen.getByRole("button", { name: "nav.start" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      screen.getByRole("button", { name: "nav.models" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "nav.api" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "MCP" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "nav.skills" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "nav.prompts" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "nav.sessions" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /nav\.usageShort/ }),
    ).toHaveTextContent("$32.98");
    expect(
      screen.getByRole("button", { name: "nav.settings" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "nav.update" }),
    ).toBeInTheDocument();
  });

  it("calls section callbacks when tabs are clicked", async () => {
    const user = userEvent.setup();
    const onSelectStart = vi.fn();
    const onSelectPage = vi.fn();
    renderHeader({ view: "mcp", onSelectStart, onSelectPage });

    await user.click(screen.getByRole("button", { name: "nav.start" }));
    expect(onSelectStart).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "nav.models" }));
    expect(onSelectPage).toHaveBeenCalledWith("models");

    await user.click(screen.getByRole("button", { name: "nav.api" }));
    expect(onSelectPage).toHaveBeenCalledWith("api");

    await user.click(screen.getByRole("button", { name: "nav.update" }));
    expect(onSelectPage).toHaveBeenCalledWith("update");
  });

  it("supports inline provider search toggle, typing, and clearing", async () => {
    const user = userEvent.setup();
    const onSearchOpenChange = vi.fn();
    const onSearchTermChange = vi.fn();

    renderHeader({
      searchOpen: false,
      onSearchOpenChange,
      onSearchTermChange,
    });

    await user.click(
      screen.getByRole("button", { name: "oioiShell.searchProviders" }),
    );
    expect(onSearchOpenChange).toHaveBeenCalledWith(true);

    renderHeader({
      searchOpen: true,
      searchTerm: "mirror",
      onSearchOpenChange,
      onSearchTermChange,
    });

    const input = screen.getByRole("textbox", {
      name: "oioiShell.searchProviders",
    });
    expect(input).toHaveValue("mirror");
    await user.type(input, "s");
    expect(onSearchTermChange).toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", { name: "oioiShell.closeSearch" }),
    );
    expect(onSearchTermChange).toHaveBeenCalledWith("");
    expect(onSearchOpenChange).toHaveBeenCalledWith(false);
  });

  it("toggles between light and dark theme", async () => {
    const user = userEvent.setup();
    mocks.theme = "light";
    renderHeader();

    await user.click(
      screen.getByRole("button", { name: "oioiShell.toggleTheme" }),
    );
    expect(mocks.setTheme).toHaveBeenCalledWith("dark");
  });

  it("shows an indicator dot on the update tab when an update is available", () => {
    mocks.hasUpdate = true;
    renderHeader();

    const updateBtn = screen.getByRole("button", { name: "nav.update" });
    expect(updateBtn.querySelector(".bg-red-500")).toBeInTheDocument();
    expect(updateBtn.querySelector(".bg-emerald-500")).toBeNull();
  });
});
