import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  OiOiPortalBroadcast,
  OiOiPortalInboxView,
} from "@/lib/api/oioiAccount";
import type { WhatsNewEntry } from "@/lib/whatsNew";
import { resetOiOiAnnouncementMemoryCacheForTests } from "@/lib/oioiAnnouncement";
import { createTestQueryClient } from "../utils/testQueryClient";

const mocks = vi.hoisted(() => ({
  getPortalInbox: vi.fn(),
  markPortalInboxRead: vi.fn(),
  getAllProviders: vi.fn(),
  version: "0.4.48",
  settings: undefined as
    | {
        firstRunNoticeConfirmed?: boolean;
        newLayoutNoticeConfirmed?: boolean;
        whatsNewSeenVersion?: string;
      }
    | undefined,
  whatsNewEntries: [] as WhatsNewEntry[],
}));

vi.mock("@/lib/api/oioiAccount", () => ({
  oioiAccountApi: {
    getPortalInbox: mocks.getPortalInbox,
    markPortalInboxRead: mocks.markPortalInboxRead,
  },
}));
vi.mock("@/lib/api", () => ({
  providersApi: { getAll: mocks.getAllProviders },
}));
vi.mock("@/lib/query", () => ({
  useSettingsQuery: () => ({ data: mocks.settings }),
}));
vi.mock("@tauri-apps/api/app", () => ({
  getVersion: async () => mocks.version,
}));
vi.mock("@/lib/whatsNew", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/whatsNew")>()),
  get WHATS_NEW_ENTRIES() {
    return mocks.whatsNewEntries;
  },
}));

import {
  ANNOUNCEMENT_CHECK_INTERVAL_MS,
  ANNOUNCEMENT_FOCUS_THROTTLE_MS,
  OiOiAnnouncementNotice,
} from "@/components/oioi/OiOiAnnouncementDialog";

const makeBroadcast = (
  id: number,
  overrides: Partial<OiOiPortalBroadcast> = {},
): OiOiPortalBroadcast => ({
  id,
  title: `系统通知 ${id}`,
  content: `这里是公告内容 ${id}`,
  unread: true,
  createdAt: `2026-12-${String(Math.min(Math.max(id, 1), 28)).padStart(2, "0")}T09:30:00.000Z`,
  ...overrides,
});

const makeInbox = (
  broadcasts: OiOiPortalBroadcast[],
  overrides: Partial<OiOiPortalInboxView> = {},
): OiOiPortalInboxView => ({
  origin: "https://oioiart.com",
  unreadCount: broadcasts.filter((b) => b.unread).length,
  email: "user@example.com",
  emailVerified: true,
  tickets: [],
  broadcasts,
  ...overrides,
});

function renderNotice(props: {
  enabled?: boolean;
  originHint?: string;
  unreadPortalCount?: number;
  checkNonce?: number;
  onUnreadPortalCountChange?: (count: number) => void;
  onViewAllAnnouncements?: () => void;
}) {
  const client = createTestQueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <OiOiAnnouncementNotice
        enabled={props.enabled ?? true}
        originHint={props.originHint}
        unreadPortalCount={props.unreadPortalCount}
        checkNonce={props.checkNonce}
        onUnreadPortalCountChange={props.onUnreadPortalCountChange}
        onViewAllAnnouncements={props.onViewAllAnnouncements}
      />
    </QueryClientProvider>,
  );
  return {
    ...view,
    rerenderNotice: (nextProps: typeof props) =>
      view.rerender(
        <QueryClientProvider client={client}>
          <OiOiAnnouncementNotice
            enabled={nextProps.enabled ?? true}
            originHint={nextProps.originHint}
            unreadPortalCount={nextProps.unreadPortalCount}
            checkNonce={nextProps.checkNonce}
            onUnreadPortalCountChange={nextProps.onUnreadPortalCountChange}
            onViewAllAnnouncements={nextProps.onViewAllAnnouncements}
          />
        </QueryClientProvider>,
      ),
  };
}

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
  });

describe("OiOiAnnouncementNotice", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetOiOiAnnouncementMemoryCacheForTests();
    mocks.version = "0.4.48";
    mocks.settings = {
      firstRunNoticeConfirmed: true,
      newLayoutNoticeConfirmed: true,
      whatsNewSeenVersion: "0.4.48",
    };
    mocks.whatsNewEntries = [
      {
        version: "0.4.48",
        items: [{ type: "fix", zh: "示例更新", en: "Sample update" }],
      },
    ];
    mocks.getPortalInbox.mockReset().mockResolvedValue(makeInbox([]));
    mocks.markPortalInboxRead.mockReset().mockResolvedValue({ unreadCount: 0 });
    mocks.getAllProviders.mockReset().mockResolvedValue({ p1: { id: "p1" } });
  });

  it("fetches inbox when signed in and displays the latest announcement title, content and time", async () => {
    const latest = makeBroadcast(12, {
      title: "模型价格调整通知",
      content: "自本周五起部分模型计费倍率调整。",
      createdAt: "2026-12-20T08:00:00.000Z",
    });
    mocks.getPortalInbox.mockResolvedValue(makeInbox([latest]));

    renderNotice({ enabled: true });

    expect(await screen.findByText("模型价格调整通知")).toBeInTheDocument();
    expect(
      screen.getByText("自本周五起部分模型计费倍率调整。"),
    ).toBeInTheDocument();
    expect(screen.getByText("oioiAnnouncement.badge")).toBeInTheDocument();
    // 校验发布时间已渲染
    expect(screen.getByText(/2026/)).toBeInTheDocument();
    expect(mocks.getPortalInbox).toHaveBeenCalledTimes(1);
  });

  it("does not fetch or open when unauthenticated", async () => {
    mocks.getPortalInbox.mockResolvedValue(makeInbox([makeBroadcast(1)]));

    renderNotice({ enabled: false });
    await settle();

    expect(mocks.getPortalInbox).not.toHaveBeenCalled();
    expect(
      screen.queryByText("oioiAnnouncement.badge"),
    ).not.toBeInTheDocument();
  });

  it("waits for first-run, new-layout, and whats-new dialogs before checking", async () => {
    mocks.getPortalInbox.mockResolvedValue(makeInbox([makeBroadcast(21)]));

    // 1. 首次欢迎未确认
    mocks.settings = { firstRunNoticeConfirmed: false };
    const first = renderNotice({ enabled: true });
    await settle();
    expect(mocks.getPortalInbox).not.toHaveBeenCalled();
    first.unmount();

    // 2. 新版布局弹窗未确认且存在供应商
    mocks.settings = {
      firstRunNoticeConfirmed: true,
      whatsNewSeenVersion: "0.4.48",
    };
    const second = renderNotice({ enabled: true });
    await waitFor(() => expect(mocks.getAllProviders).toHaveBeenCalled());
    await settle();
    expect(mocks.getPortalInbox).not.toHaveBeenCalled();
    second.unmount();

    // 3. 更新摘要待展示
    mocks.settings = {
      firstRunNoticeConfirmed: true,
      newLayoutNoticeConfirmed: true,
      whatsNewSeenVersion: "0.4.47",
    };
    const third = renderNotice({ enabled: true });
    await settle();
    expect(mocks.getPortalInbox).not.toHaveBeenCalled();

    // 清空更新摘要后自动检查并弹出
    mocks.settings = {
      firstRunNoticeConfirmed: true,
      newLayoutNoticeConfirmed: true,
      whatsNewSeenVersion: "0.4.48",
    };
    third.rerenderNotice({ enabled: true });
    expect(await screen.findByText("系统通知 21")).toBeInTheDocument();
  });

  it("saves local seen cache on confirm without calling markPortalInboxRead and does not reappear on remount", async () => {
    const item = makeBroadcast(15);
    mocks.getPortalInbox.mockResolvedValue(makeInbox([item]));

    const first = renderNotice({ enabled: true });
    expect(await screen.findByText("系统通知 15")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAnnouncement.confirm" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("系统通知 15")).not.toBeInTheDocument(),
    );
    expect(mocks.markPortalInboxRead).not.toHaveBeenCalled();
    first.unmount();

    // 重新挂载不再弹出
    renderNotice({ enabled: true });
    await waitFor(() => expect(mocks.getPortalInbox).toHaveBeenCalledTimes(2));
    await settle();
    expect(screen.queryByText("系统通知 15")).not.toBeInTheDocument();
  });

  it("saves local cache, closes dialog, and triggers onViewAllAnnouncements without calling markPortalInboxRead", async () => {
    const onViewAll = vi.fn();
    mocks.getPortalInbox.mockResolvedValue(makeInbox([makeBroadcast(16)]));

    renderNotice({ enabled: true, onViewAllAnnouncements: onViewAll });
    expect(await screen.findByText("系统通知 16")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAnnouncement.viewAll" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("系统通知 16")).not.toBeInTheDocument(),
    );
    expect(onViewAll).toHaveBeenCalledTimes(1);
    expect(mocks.markPortalInboxRead).not.toHaveBeenCalled();
  });

  it("shows only the newest broadcast when multiple exist and skips older ones on next mount", async () => {
    const broadcasts = [
      makeBroadcast(10),
      makeBroadcast(12),
      makeBroadcast(11),
    ];
    mocks.getPortalInbox.mockResolvedValue(makeInbox(broadcasts));

    const first = renderNotice({ enabled: true });
    expect(await screen.findByText("系统通知 12")).toBeInTheDocument();
    expect(screen.queryByText("系统通知 11")).not.toBeInTheDocument();
    expect(screen.queryByText("系统通知 10")).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAnnouncement.confirm" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("系统通知 12")).not.toBeInTheDocument(),
    );
    first.unmount();

    renderNotice({ enabled: true });
    await waitFor(() => expect(mocks.getPortalInbox).toHaveBeenCalledTimes(2));
    await settle();
    expect(screen.queryByText("系统通知 11")).not.toBeInTheDocument();
    expect(screen.queryByText("系统通知 10")).not.toBeInTheDocument();
  });

  it("re-checks and shows new announcement when unreadPortalCount increases during the session", async () => {
    const onUnreadChange = vi.fn();
    mocks.getPortalInbox.mockResolvedValueOnce(
      makeInbox([makeBroadcast(10)], { unreadCount: 1 }),
    );

    const view = renderNotice({
      enabled: true,
      unreadPortalCount: 1,
      onUnreadPortalCountChange: onUnreadChange,
    });
    expect(await screen.findByText("系统通知 10")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "oioiAnnouncement.confirm" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("系统通知 10")).not.toBeInTheDocument(),
    );

    mocks.getPortalInbox.mockResolvedValueOnce(
      makeInbox([makeBroadcast(11), makeBroadcast(10)], { unreadCount: 2 }),
    );
    view.rerenderNotice({
      enabled: true,
      unreadPortalCount: 2,
      onUnreadPortalCountChange: onUnreadChange,
    });

    expect(await screen.findByText("系统通知 11")).toBeInTheDocument();
    expect(mocks.getPortalInbox).toHaveBeenCalledTimes(2);
    expect(mocks.markPortalInboxRead).not.toHaveBeenCalled();
  });

  it("silently ignores fetch errors without polluting localStorage", async () => {
    mocks.getPortalInbox.mockRejectedValueOnce(new Error("network error"));

    renderNotice({ enabled: true });
    await waitFor(() => expect(mocks.getPortalInbox).toHaveBeenCalledTimes(1));
    await settle();

    expect(
      screen.queryByText("oioiAnnouncement.badge"),
    ).not.toBeInTheDocument();
    expect(window.localStorage.length).toBe(0);
  });

  it("re-checks immediately when checkNonce increments even if unreadCount is unchanged", async () => {
    mocks.getPortalInbox.mockResolvedValueOnce(
      makeInbox([], { unreadCount: 1 }),
    );
    const view = renderNotice({
      enabled: true,
      unreadPortalCount: 1,
      checkNonce: 0,
    });
    await waitFor(() => expect(mocks.getPortalInbox).toHaveBeenCalledTimes(1));

    mocks.getPortalInbox.mockResolvedValueOnce(
      makeInbox([], {
        unreadCount: 1,
        groupInvites: [
          {
            id: "group_invite:CXG-NONCE-1:1",
            groupNo: "CXG-NONCE-1",
            leaderUserId: 10,
            leaderDisplayName: "团长A",
            planId: 2,
            planName: "钻石月卡",
            planSpec: "$480.00 · 1 个月",
            originalAmountFen: 25800,
            originalAmount: "258.00",
            groupAmountFen: 23220,
            groupAmount: "232.20",
            discountBps: 9000,
            refundFeeBps: 500,
            expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(),
            createdAt: "2026-12-25T08:00:00.000Z",
          },
        ],
      }),
    );
    view.rerenderNotice({
      enabled: true,
      unreadPortalCount: 1,
      checkNonce: 1,
    });

    expect(
      await screen.findByText("oioiAnnouncement.groupInviteBadge"),
    ).toBeInTheDocument();
    expect(mocks.getPortalInbox).toHaveBeenCalledTimes(2);
  });

  it("uses 30s background interval and 5s focus throttle so returning to window fetches promptly", async () => {
    expect(ANNOUNCEMENT_CHECK_INTERVAL_MS).toBe(30 * 1000);
    expect(ANNOUNCEMENT_FOCUS_THROTTLE_MS).toBe(5 * 1000);

    let now = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      mocks.getPortalInbox.mockResolvedValueOnce(makeInbox([]));
      renderNotice({ enabled: true });
      await waitFor(() =>
        expect(mocks.getPortalInbox).toHaveBeenCalledTimes(1),
      );

      // Focus within 5s is throttled
      now += 2_000;
      window.dispatchEvent(new Event("focus"));
      await settle();
      expect(mocks.getPortalInbox).toHaveBeenCalledTimes(1);

      // Focus after 6s fetches immediately without waiting 30s
      now += 4_000;
      mocks.getPortalInbox.mockResolvedValueOnce(
        makeInbox([makeBroadcast(88, { title: "切回前台新通知" })]),
      );
      window.dispatchEvent(new Event("focus"));
      expect(await screen.findByText("切回前台新通知")).toBeInTheDocument();
      expect(mocks.getPortalInbox).toHaveBeenCalledTimes(2);
    } finally {
      nowSpy.mockRestore();
    }
  });
});
