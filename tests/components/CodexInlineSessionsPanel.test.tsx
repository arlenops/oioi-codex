import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CodexInlineSessionsPanel } from "@/components/oioi/CodexInlineSessionsPanel";
import { oioiAccountApi } from "@/lib/api/oioiAccount";
import { sessionsApi } from "@/lib/api/sessions";
import type { SessionMeta } from "@/types";

const toastSuccessMock = vi.fn();
const toastErrorMock = vi.fn();

vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccessMock(...args),
    error: (...args: unknown[]) => toastErrorMock(...args),
  },
}));

const HOUR = 3600 * 1000;

const renderInlinePanel = (
  codexSessions: SessionMeta[],
  activeModeKind: "mirror" | "official" = "mirror",
) => {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <CodexInlineSessionsPanel
        codexSessions={codexSessions}
        activeModeKind={activeModeKind}
      />
    </QueryClientProvider>,
  );
};

describe("CodexInlineSessionsPanel", () => {
  beforeEach(() => {
    toastSuccessMock.mockReset();
    toastErrorMock.mockReset();
  });

  it("filters by active mode vs all, supports project/time sorting and search, and migrates to target provider with Restart Codex", async () => {
    const now = Date.now();
    const sessions: SessionMeta[] = [
      {
        providerId: "codex",
        sessionId: "mirror-1",
        title: "Mirror Pelican Task",
        summary: "Pelican rides bike",
        projectDir: "/Users/arlen/Documents/Codex/2026-12-17/pelican",
        createdAt: now - 2 * HOUR,
        lastActiveAt: now - HOUR,
        sourcePath: "/mock/codex/mirror-1.jsonl",
        codexModelProvider: "custom",
      },
      {
        providerId: "codex",
        sessionId: "official-1",
        title: "Official Gateway Task",
        summary: "Retry middleware updated",
        projectDir: "/Users/arlen/code/gateway",
        createdAt: now - 5 * HOUR,
        lastActiveAt: now - 3 * HOUR,
        sourcePath: "/mock/codex/official-1.jsonl",
        codexModelProvider: "openai",
      },
    ];

    const migrateSpy = vi.spyOn(sessionsApi, "migrateCodexSession");
    const openDesktopSpy = vi
      .spyOn(oioiAccountApi, "openDesktopApp")
      .mockResolvedValue({
        appName: "Codex",
        outcome: "launchedNormal",
        zhEnabled: false,
        localeConfirmed: false,
        cjkControlCount: 0,
      });

    renderInlinePanel(sessions, "mirror");

    // Default scope shows only active mirror ("custom") sessions grouped by project
    expect(screen.getByText("Mirror Pelican Task")).toBeInTheDocument();
    expect(screen.queryByText("Official Gateway Task")).not.toBeInTheDocument();
    expect(screen.getByText("镜像/第三方")).toBeInTheDocument();

    // Switch to "全部" shows both buckets
    await userEvent.click(
      screen.getByRole("button", { name: /codexMode\.scopeAll/ }),
    );
    expect(screen.getByText("Official Gateway Task")).toBeInTheDocument();
    expect(screen.getByText("官方")).toBeInTheDocument();

    // Switch to "按时间" keeps rows visible without project headers
    await userEvent.click(
      screen.getByRole("button", { name: "codexMode.sortByTime" }),
    );
    expect(screen.getByText("Mirror Pelican Task")).toBeInTheDocument();

    // Search filters rows cleanly
    const searchInput = screen.getByRole("textbox", {
      name: "codexMode.chatSearchPlaceholder",
    });
    await userEvent.type(searchInput, "Gateway");
    expect(screen.getByText("Official Gateway Task")).toBeInTheDocument();
    expect(screen.queryByText("Mirror Pelican Task")).not.toBeInTheDocument();

    // One-click migrate official -> mirror ("custom") passes targetProvider="custom" and includes Restart Codex action
    await userEvent.click(
      screen.getByRole("button", { name: "codexMode.migrateToMirror" }),
    );
    await waitFor(() =>
      expect(migrateSpy).toHaveBeenCalledWith(
        "/mock/codex/official-1.jsonl",
        " (已迁移)",
        "custom",
      ),
    );
    await waitFor(() =>
      expect(toastSuccessMock).toHaveBeenCalledWith(
        "已无损克隆到目标模式（镜像/第三方）",
        expect.objectContaining({
          action: expect.objectContaining({
            label: "重启 Codex",
          }),
        }),
      ),
    );

    const toastOptions = toastSuccessMock.mock.calls[0][1] as {
      action: { onClick: () => void };
    };
    toastOptions.action.onClick();
    await waitFor(() =>
      expect(openDesktopSpy).toHaveBeenCalledWith({ forceRestart: true }),
    );

    migrateSpy.mockRestore();
    openDesktopSpy.mockRestore();
  });
});
