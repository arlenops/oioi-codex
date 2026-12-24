import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CodexRestartReminderDialog } from "@/components/oioi/CodexRestartReminderDialog";
import type { OiOiDesktopLaunchResult } from "@/lib/api/oioiAccount";
import {
  dismissCodexRestartReminder,
  openCodexRestartReminder,
} from "@/utils/codexRestartReminder";

const mocks = vi.hoisted(() => ({
  openDesktopApp:
    vi.fn<
      (options?: { forceRestart?: boolean }) => Promise<OiOiDesktopLaunchResult>
    >(),
  toastSuccess: vi.fn<(msg: string) => void>(),
  toastInfo: vi.fn<(msg: string) => void>(),
}));

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string) => key,
      i18n: { language: "zh", resolvedLanguage: "zh" },
    }),
  };
});

vi.mock("@/lib/api/oioiAccount", () => ({
  DESKTOP_APP_NOT_INSTALLED_PREFIX: "DESKTOP_APP_NOT_INSTALLED:",
  oioiAccountApi: {
    openDesktopApp: mocks.openDesktopApp,
  },
}));

vi.mock("@/lib/toast", () => ({
  toast: {
    success: mocks.toastSuccess,
    info: mocks.toastInfo,
    error: vi.fn(),
  },
}));

describe("CodexRestartReminderDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dismissCodexRestartReminder();
    mocks.openDesktopApp.mockResolvedValue({
      appName: "ChatGPT",
      outcome: "launchedNormal",
      zhEnabled: false,
      localeConfirmed: false,
      cjkControlCount: 0,
    });
  });

  afterEach(() => {
    cleanup();
    dismissCodexRestartReminder();
  });

  it("renders title, warning, summary, extra hint, and triggers secondary action", () => {
    const onMigrate = vi.fn();
    render(<CodexRestartReminderDialog />);
    expect(
      screen.queryByText("oioiAccount.restartReminderTitle"),
    ).not.toBeInTheDocument();

    act(() => {
      openCodexRestartReminder({
        summary: "已切换至 Codex官方版",
        extraHint: "旧镜像版会话请新建聊天或迁移后继续。",
        secondaryAction: {
          label: "去会话页迁移",
          onClick: onMigrate,
        },
      });
    });

    expect(
      screen.getByText("oioiAccount.restartReminderTitle"),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText("oioiAccount.restartReminderWarning").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByText("oioiAccount.restartReminderApplyNote"),
    ).toBeInTheDocument();
    expect(screen.getByText("已切换至 Codex官方版")).toBeInTheDocument();
    expect(
      screen.getByText("旧镜像版会话请新建聊天或迁移后继续。"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "去会话页迁移" }));
    expect(onMigrate).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByText("oioiAccount.restartReminderTitle"),
    ).not.toBeInTheDocument();
  });

  it("restarts GPT desktop app on confirm button click and invokes onRestarted", async () => {
    const onRestarted = vi.fn();
    render(<CodexRestartReminderDialog onRestarted={onRestarted} />);

    act(() => {
      openCodexRestartReminder({ summary: "已开启客户端汉化" });
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "oioiAccount.restartReminderRestartNowBtn",
      }),
    );

    await waitFor(() => {
      expect(mocks.openDesktopApp).toHaveBeenCalledWith({ forceRestart: true });
    });
    expect(onRestarted).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(
        screen.queryByText("oioiAccount.restartReminderTitle"),
      ).not.toBeInTheDocument();
    });
  });

  it("keeps dialog open and shows sanitized error when restart fails", async () => {
    mocks.openDesktopApp.mockRejectedValueOnce(
      new Error("DESKTOP_APP_NOT_INSTALLED:未检测到 ChatGPT 客户端"),
    );
    render(<CodexRestartReminderDialog />);

    act(() => {
      openCodexRestartReminder();
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "oioiAccount.restartReminderRestartNowBtn",
      }),
    );

    expect(
      await screen.findByText("未检测到 ChatGPT 客户端"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("oioiAccount.restartReminderTitle"),
    ).toBeInTheDocument();
  });

  it("closes without restarting when clicking later or close icon", () => {
    render(<CodexRestartReminderDialog />);

    act(() => {
      openCodexRestartReminder();
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "oioiAccount.restartReminderLaterBtn",
      }),
    );
    expect(
      screen.queryByText("oioiAccount.restartReminderTitle"),
    ).not.toBeInTheDocument();
    expect(mocks.openDesktopApp).not.toHaveBeenCalled();

    act(() => {
      openCodexRestartReminder();
    });
    fireEvent.click(screen.getByRole("button", { name: "common.close" }));
    expect(
      screen.queryByText("oioiAccount.restartReminderTitle"),
    ).not.toBeInTheDocument();
    expect(mocks.openDesktopApp).not.toHaveBeenCalled();
  });
});
