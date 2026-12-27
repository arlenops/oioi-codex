import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OiOiQrCode } from "@/components/oioi/OiOiQrCode";
import { OiOiInAppCheckoutPanel } from "@/components/oioi/OiOiInAppCheckoutPanel";
import {
  GROUP_LOOKUP_DEBOUNCE_MS,
  GROUP_RESEND_COOLDOWN_SECONDS,
  OiOiGroupBuyInviteDialog,
} from "@/components/oioi/OiOiGroupBuyInviteDialog";
import { GROUP_BUY_RULES_CONFIRM_SECONDS } from "@/components/oioi/OiOiGroupBuyRulesConfirmDialog";
import { OiOiGroupBuyJoinDialog } from "@/components/oioi/OiOiGroupBuyJoinDialog";
import { OiOiTopUpDialog } from "@/components/oioi/OiOiTopUpDialog";
import {
  LEADER_GROUP_POLL_INTERVAL_MS,
  OiOiAnnouncementNotice,
} from "@/components/oioi/OiOiAnnouncementDialog";
import { resetOiOiAnnouncementMemoryCacheForTests } from "@/lib/oioiAnnouncement";
import {
  resetOiOiGroupCelebrationCacheForTests,
  trackPendingLeaderGroupBuy,
} from "@/lib/oioiGroupCelebration";
import type {
  OiOiCodexPlansView,
  OiOiGroupBuyView,
  OiOiPortalInboxView,
} from "@/lib/api/oioiAccount";
import { createTestQueryClient } from "../utils/testQueryClient";

const mocks = vi.hoisted(() => ({
  listPlans: vi.fn<() => Promise<OiOiCodexPlansView>>(),
  listOrders: vi.fn(),
  listGroupBuys: vi.fn(),
  createOrder: vi.fn(),
  createGroupBuy: vi.fn(),
  getGroupBuy: vi.fn(),
  orderPaySession: vi.fn(),
  getOrder: vi.fn(),
  openPaymentUrl: vi.fn(),
  openPaymentWindow: vi.fn(),
  closePaymentWindow: vi.fn(),
  lookupGroupBuyUser: vi.fn(),
  inviteGroupBuyUser: vi.fn(),
  cancelGroupBuy: vi.fn(),
  joinGroupBuyOrder: vi.fn(),
  submitGroupBuyRefundTicket: vi.fn(),
  getPortalInbox: vi.fn<() => Promise<OiOiPortalInboxView>>(),
  getPortalInvites: vi.fn(),
  markPortalInboxRead: vi.fn(),
  getAllProviders: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  launchCelebrationFireworks: vi.fn(),
}));

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  const stableT = (key: string, options?: Record<string, unknown>) => {
    if (!options) return key;
    const pairs = Object.entries(options)
      .map(([k, v]) => `${k}=${String(v)}`)
      .join(",");
    return pairs ? `${key}:${pairs}` : key;
  };
  const stableI18n = { language: "zh", resolvedLanguage: "zh" };
  return {
    ...actual,
    useTranslation: () => ({
      t: stableT,
      i18n: stableI18n,
    }),
  };
});

vi.mock("@/lib/api/oioiAccount", () => ({
  oioiAccountApi: {
    listPlans: mocks.listPlans,
    listOrders: mocks.listOrders,
    listGroupBuys: mocks.listGroupBuys,
    createOrder: mocks.createOrder,
    createGroupBuy: mocks.createGroupBuy,
    getGroupBuy: mocks.getGroupBuy,
    orderPaySession: mocks.orderPaySession,
    getOrder: mocks.getOrder,
    openPaymentUrl: mocks.openPaymentUrl,
    openPaymentWindow: mocks.openPaymentWindow,
    closePaymentWindow: mocks.closePaymentWindow,
    lookupGroupBuyUser: mocks.lookupGroupBuyUser,
    inviteGroupBuyUser: mocks.inviteGroupBuyUser,
    cancelGroupBuy: mocks.cancelGroupBuy,
    joinGroupBuyOrder: mocks.joinGroupBuyOrder,
    submitGroupBuyRefundTicket: mocks.submitGroupBuyRefundTicket,
    getPortalInbox: mocks.getPortalInbox,
    getPortalInvites: mocks.getPortalInvites,
    markPortalInboxRead: mocks.markPortalInboxRead,
  },
}));

vi.mock("@/lib/api", () => ({
  providersApi: { getAll: mocks.getAllProviders },
  settingsApi: { openExternal: vi.fn() },
}));

vi.mock("@/lib/query", () => ({
  useSettingsQuery: () => ({
    data: {
      firstRunNoticeConfirmed: true,
      newLayoutNoticeConfirmed: true,
      whatsNewSeenVersion: "0.4.51",
    },
  }),
}));

vi.mock("@tauri-apps/api/app", () => ({
  getVersion: async () => "0.4.51",
}));

vi.mock("@/lib/whatsNew", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/whatsNew")>()),
  WHATS_NEW_ENTRIES: [],
}));

vi.mock("@/lib/toast", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    info: mocks.toastInfo,
  },
}));

vi.mock("@/utils/celebrationFireworks", () => ({
  launchCelebrationFireworks: mocks.launchCelebrationFireworks,
}));

function makeGroupBuy(
  overrides: Partial<OiOiGroupBuyView> = {},
): OiOiGroupBuyView {
  return {
    id: 1,
    groupNo: "CXG202612250001",
    planId: 2,
    planCode: "diamond-monthly",
    planName: "钻石月卡",
    originalAmountFen: 25800,
    originalAmount: "258.00",
    groupAmountFen: 23220,
    groupAmount: "232.20",
    discountBps: 9000,
    groupSize: 2,
    expireHours: 24,
    refundFeeBps: 500,
    refundFeeFen: 1161,
    refundFeeAmount: "11.61",
    refundableAmountFen: 22059,
    refundableAmount: "220.59",
    leaderUserId: 10,
    leaderDisplayName: "团长A",
    leaderOrderNo: "ORD-LEADER-1",
    leaderPayStatus: "paid",
    leaderFulfillStatus: "waiting_group",
    inviteVersion: 0,
    myRole: "leader",
    status: "awaiting_invite",
    expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    remainingSeconds: 86400,
    refundStatus: "none",
    createdAt: "2026-12-25T04:00:00Z",
    updatedAt: "2026-12-25T04:00:00Z",
    ...overrides,
  };
}

describe("OiOi QR checkout & group-buy flow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    resetOiOiAnnouncementMemoryCacheForTests();
    resetOiOiGroupCelebrationCacheForTests();
    mocks.listOrders.mockResolvedValue([]);
    mocks.listGroupBuys.mockResolvedValue([]);
    mocks.openPaymentWindow.mockResolvedValue(true);
    mocks.closePaymentWindow.mockResolvedValue(true);
    mocks.openPaymentUrl.mockResolvedValue(true);
    mocks.getAllProviders.mockResolvedValue({});
  });

  afterEach(() => {
    cleanup();
  });

  it("renders pure SVG QR, data image QR, and empty fallback safely", () => {
    const { rerender } = render(
      <OiOiQrCode value="weixin://wxpay/bizpayurl?pr=ABC123" alt="WeChat QR" />,
    );
    expect(screen.getByTestId("oioi-qr-svg")).toBeInTheDocument();

    rerender(
      <OiOiQrCode value="data:image/png;base64,iVBORw0KGgo=" alt="PNG QR" />,
    );
    expect(screen.getByTestId("oioi-qr-image")).toBeInTheDocument();

    rerender(<OiOiQrCode value="" alt="Empty QR" />);
    expect(screen.getByTestId("oioi-qr-empty")).toBeInTheDocument();
  });

  it("switches payment channel via orderPaySession and handles webview window fallback", async () => {
    mocks.orderPaySession.mockResolvedValue({
      orderNo: "ORD-SW-1",
      payStatus: "pending",
      fulfillStatus: "pending",
      amountFen: 23220,
      amount: "232.20",
      paymentUrl: "https://pay.example.test/alipay",
      checkoutMode: "webview",
      payChannel: "alipay",
      qrCodeUrl: "",
      payUrl: "https://pay.example.test/alipay",
    });

    const onSessionChange = vi.fn();
    const { rerender } = render(
      <OiOiInAppCheckoutPanel
        session={{
          orderNo: "ORD-SW-1",
          planName: "钻石月卡",
          amount: "232.20",
          payStatus: "pending",
          fulfillStatus: "pending",
          paymentUrl: "https://pay.example.test/wx",
          checkoutMode: "qrcode",
          payChannel: "wxpay",
          qrCodeUrl: "weixin://wxpay/bizpayurl?pr=WX",
        }}
        onSessionChange={onSessionChange}
        onCheckNow={vi.fn()}
      />,
    );

    expect(screen.getByTestId("oioi-qr-svg")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("tab", { name: "oioiAccount.checkoutChannelAlipay" }),
    );

    await waitFor(() => {
      expect(mocks.orderPaySession).toHaveBeenCalledWith("ORD-SW-1", {
        payChannel: "alipay",
        checkoutMode: "qrcode",
      });
      expect(mocks.openPaymentWindow).toHaveBeenCalledWith(
        "https://pay.example.test/alipay",
      );
    });

    rerender(
      <OiOiInAppCheckoutPanel
        session={{
          orderNo: "ORD-SW-1",
          planName: "钻石月卡",
          amount: "232.20",
          payStatus: "paid",
          fulfillStatus: "fulfilled",
          paymentUrl: "https://pay.example.test/alipay",
          checkoutMode: "webview",
          payChannel: "alipay",
          payUrl: "https://pay.example.test/alipay",
        }}
        onCheckNow={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(mocks.closePaymentWindow).toHaveBeenCalled();
    });
  });

  it("starts group buy from TopUpDialog, celebrates waiting_group, looks up friend, and sends invite", async () => {
    const gb = makeGroupBuy();
    mocks.listPlans.mockResolvedValue({
      currency: "CNY",
      paymentAvailable: true,
      paymentUnavailableReason: "",
      availablePayChannels: ["wxpay", "alipay"],
      items: [
        {
          id: 2,
          code: "diamond-monthly",
          name: "钻石月卡",
          description: "主力推荐",
          planType: "subscription",
          quotaCents: 48000,
          quotaUsd: 480,
          amountFen: 25800,
          amount: "258.00",
          badge: "推荐",
          sortOrder: 1,
          enabled: true,
          newapiPlanId: 102,
          unlimitedQuota: false,
          totalQuotaUnits: 240000000,
          durationUnit: "month",
          durationValue: 1,
          groupBuyEnabled: true,
          groupBuyDiscountBps: 9000,
          groupBuySize: 2,
          groupBuyAmountFen: 23220,
          groupBuyAmount: "232.20",
          groupBuyExpireHours: 24,
          groupBuyRefundFeeBps: 500,
        },
      ],
    });
    mocks.createGroupBuy.mockResolvedValue({
      groupBuy: makeGroupBuy({ status: "pending_leader_pay" }),
      order: {
        orderNo: "ORD-LEADER-1",
        planId: 2,
        planCode: "diamond-monthly",
        planName: "钻石月卡",
        planType: "subscription",
        quotaCents: 48000,
        quotaUsd: 480,
        quotaUnits: 240000000,
        amountFen: 23220,
        amount: "232.20",
        provider: "dulupay",
        payStatus: "pending",
        fulfillStatus: "pending",
        createdAt: "2026-12-25T04:00:00Z",
      },
      orderNo: "ORD-LEADER-1",
      paymentUrl: "https://pay.example.test/leader",
      checkoutMode: "qrcode",
      payChannel: "wxpay",
      qrCodeUrl: "weixin://wxpay/bizpayurl?pr=LEADER",
      payUrl: "https://pay.example.test/leader",
      payStatus: "pending",
      fulfillStatus: "pending",
      amountFen: 23220,
      amount: "232.20",
      createdAt: "2026-12-25T04:00:00Z",
    });
    mocks.getOrder.mockResolvedValue({
      orderNo: "ORD-LEADER-1",
      planId: 2,
      planCode: "diamond-monthly",
      planName: "钻石月卡",
      planType: "subscription",
      quotaCents: 48000,
      quotaUsd: 480,
      quotaUnits: 240000000,
      amountFen: 23220,
      amount: "232.20",
      provider: "dulupay",
      payStatus: "paid",
      fulfillStatus: "waiting_group",
      groupBuyNo: gb.groupNo,
      createdAt: "2026-12-25T04:00:00Z",
    });
    mocks.getGroupBuy.mockResolvedValue(gb);
    mocks.lookupGroupBuyUser.mockResolvedValue({
      userId: 30,
      displayName: "好友B",
      maskedUsername: "fr***B",
      avatarInitial: "B",
    });
    mocks.inviteGroupBuyUser.mockResolvedValue({
      groupBuy: makeGroupBuy({
        status: "invited",
        inviteeUserId: 30,
        inviteeDisplayName: "好友B",
        inviteVersion: 1,
      }),
      invitee: {
        userId: 30,
        displayName: "好友B",
        maskedUsername: "fr***B",
        avatarInitial: "B",
      },
    });

    render(
      <OiOiTopUpDialog
        open={true}
        onOpenChange={vi.fn()}
        subscription={null}
        onSubscriptionUpdated={vi.fn()}
      />,
    );

    const groupBtn = await screen.findByRole("button", {
      name: /oioiAccount\.subGroupBuyButton:discount=9折/,
    });
    vi.useFakeTimers();
    try {
      fireEvent.click(groupBtn);
      expect(
        screen.getByTestId("group-buy-rules-confirm-dialog"),
      ).toBeInTheDocument();
      expect(mocks.createGroupBuy).not.toHaveBeenCalled();
      act(() => {
        vi.advanceTimersByTime(GROUP_BUY_RULES_CONFIRM_SECONDS * 1000);
      });
      expect(
        screen.getByTestId("group-buy-rules-confirm-btn"),
      ).not.toBeDisabled();
    } finally {
      vi.useRealTimers();
    }
    fireEvent.click(screen.getByTestId("group-buy-rules-confirm-btn"));

    await waitFor(() => {
      expect(mocks.createGroupBuy).toHaveBeenCalledWith(2, {
        payChannel: "wxpay",
        checkoutMode: "qrcode",
      });
    });
    expect(
      await screen.findByTestId("checkout-group-banner"),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.checkoutCheckPaidBtn" }),
    );
    await waitFor(() => {
      expect(mocks.launchCelebrationFireworks).toHaveBeenCalledWith(
        "group_paid",
      );
      expect(mocks.getGroupBuy).toHaveBeenCalledWith(gb.groupNo);
    });

    const input = await screen.findByPlaceholderText(
      "oioiAccount.groupLookupPlaceholder",
    );
    fireEvent.change(input, { target: { value: "30" } });
    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.groupLookupBtn" }),
    );
    expect(
      await screen.findByTestId("group-lookup-preview"),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.groupSendInviteBtn" }),
    );
    await waitFor(() => {
      expect(mocks.inviteGroupBuyUser).toHaveBeenCalledWith(gb.groupNo, 30);
    });
  });

  it("submits manual refund ticket for expired group buy showing 5% fee deduction", async () => {
    const expired = makeGroupBuy({ status: "expired", remainingSeconds: 0 });
    const onUpdated = vi.fn();
    mocks.submitGroupBuyRefundTicket.mockResolvedValue({
      groupBuy: {
        ...expired,
        refundStatus: "ticket_submitted",
        refundTicketNo: "TK-9001",
      },
      ticket: {
        id: 1,
        ticketNo: "TK-9001",
        category: "billing",
        content: "refund",
        status: "pending",
        userUnread: false,
        createdAt: "2026-12-25T05:00:00Z",
      },
    });

    render(
      <OiOiGroupBuyInviteDialog
        open={true}
        onOpenChange={vi.fn()}
        groupBuy={expired}
        onGroupBuyUpdated={onUpdated}
      />,
    );

    expect(screen.getByText("-¥11.61")).toBeInTheDocument();
    expect(screen.getByText("¥220.59")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.groupSubmitRefundBtn" }),
    );
    await waitFor(() => {
      expect(mocks.submitGroupBuyRefundTicket).toHaveBeenCalledWith(
        expired.groupNo,
        "",
      );
      expect(onUpdated).toHaveBeenCalled();
    });
    expect(screen.getByText("TK-9001")).toBeInTheDocument();
  });

  it("prioritizes group invite popup over broadcast and launches join checkout on accept", async () => {
    const expiresAt = new Date(Date.now() + 3600 * 1000).toISOString();
    mocks.getPortalInbox.mockResolvedValue({
      origin: "https://oioiart.com",
      unreadCount: 2,
      email: "u@example.com",
      emailVerified: true,
      tickets: [],
      broadcasts: [
        {
          id: 99,
          title: "普通广播公告",
          content: "广播正文",
          unread: true,
          createdAt: "2026-12-25T03:00:00Z",
        },
      ],
      groupInvites: [
        {
          id: "group_invite:CXG202612250002:1",
          groupNo: "CXG202612250002",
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
          expiresAt,
          createdAt: "2026-12-25T04:00:00Z",
        },
      ],
      groupExpiredNotices: [],
    });
    mocks.joinGroupBuyOrder.mockResolvedValue({
      groupBuy: makeGroupBuy({
        groupNo: "CXG202612250002",
        status: "invited",
        myRole: "invitee",
      }),
      order: {
        orderNo: "ORD-INVITEE-1",
        planId: 2,
        planCode: "diamond-monthly",
        planName: "钻石月卡",
        planType: "subscription",
        quotaCents: 48000,
        quotaUsd: 480,
        quotaUnits: 240000000,
        amountFen: 23220,
        amount: "232.20",
        provider: "dulupay",
        payStatus: "pending",
        fulfillStatus: "pending",
        createdAt: "2026-12-25T04:05:00Z",
      },
      orderNo: "ORD-INVITEE-1",
      paymentUrl: "https://pay.example.test/join",
      checkoutMode: "qrcode",
      payChannel: "wxpay",
      qrCodeUrl: "weixin://wxpay/bizpayurl?pr=JOIN",
      payUrl: "https://pay.example.test/join",
      payStatus: "pending",
      fulfillStatus: "pending",
      amountFen: 23220,
      amount: "232.20",
      createdAt: "2026-12-25T04:05:00Z",
    });
    mocks.getOrder.mockResolvedValue({
      orderNo: "ORD-INVITEE-1",
      planId: 2,
      planCode: "diamond-monthly",
      planName: "钻石月卡",
      planType: "subscription",
      quotaCents: 48000,
      quotaUsd: 480,
      quotaUnits: 240000000,
      amountFen: 23220,
      amount: "232.20",
      provider: "dulupay",
      payStatus: "paid",
      fulfillStatus: "fulfilled",
      createdAt: "2026-12-25T04:05:00Z",
    });

    const onSubscriptionUpdated = vi.fn();
    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <OiOiAnnouncementNotice
          enabled={true}
          onSubscriptionUpdated={onSubscriptionUpdated}
        />
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText("oioiAnnouncement.groupInviteBadge"),
    ).toBeInTheDocument();
    expect(screen.queryByText("普通广播公告")).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: "oioiAnnouncement.groupInviteAccept:amount=232.20",
      }),
    );

    await waitFor(() => {
      expect(mocks.joinGroupBuyOrder).toHaveBeenCalledWith("CXG202612250002", {
        payChannel: "wxpay",
        checkoutMode: "qrcode",
      });
    });
    expect(await screen.findByTestId("oioi-qr-svg")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.checkoutCheckPaidBtn" }),
    );
    await waitFor(() => {
      expect(mocks.toastSuccess).toHaveBeenCalledWith(
        "oioiAccount.groupCompletedReturningHomeToast",
      );
    });
    await waitFor(
      () => {
        expect(mocks.launchCelebrationFireworks).toHaveBeenCalledWith(
          "group_done",
        );
        expect(onSubscriptionUpdated).toHaveBeenCalled();
      },
      { timeout: 2500 },
    );
  });

  it("auto-polls join order to completion even when parent rerenders every second with a fresh onCompleted callback", async () => {
    vi.useFakeTimers();
    try {
      const target = {
        groupNo: "CXG202612250003",
        planName: "钻石月卡",
        planSpec: "$480.00 · 1 个月",
        leaderDisplayName: "团长A",
        groupAmount: "232.20",
        discountBps: 9000,
        refundFeeBps: 500,
        expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(),
      };
      mocks.joinGroupBuyOrder.mockResolvedValue({
        groupBuy: makeGroupBuy({
          groupNo: target.groupNo,
          status: "invited",
          myRole: "invitee",
        }),
        order: {
          orderNo: "ORD-INVITEE-AUTO-1",
          planId: 2,
          planCode: "diamond-monthly",
          planName: "钻石月卡",
          planType: "subscription",
          quotaCents: 48000,
          quotaUsd: 480,
          quotaUnits: 240000000,
          amountFen: 23220,
          amount: "232.20",
          provider: "dulupay",
          payStatus: "pending",
          fulfillStatus: "pending",
          createdAt: "2026-12-25T04:05:00Z",
        },
        orderNo: "ORD-INVITEE-AUTO-1",
        paymentUrl: "https://pay.example.test/join-auto",
        checkoutMode: "qrcode",
        payChannel: "wxpay",
        qrCodeUrl: "weixin://wxpay/bizpayurl?pr=JOINAUTO",
        payUrl: "https://pay.example.test/join-auto",
        payStatus: "pending",
        fulfillStatus: "pending",
        amountFen: 23220,
        amount: "232.20",
        createdAt: "2026-12-25T04:05:00Z",
      });
      mocks.getOrder.mockResolvedValue({
        orderNo: "ORD-INVITEE-AUTO-1",
        planId: 2,
        planCode: "diamond-monthly",
        planName: "钻石月卡",
        planType: "subscription",
        quotaCents: 48000,
        quotaUsd: 480,
        quotaUnits: 240000000,
        amountFen: 23220,
        amount: "232.20",
        provider: "dulupay",
        payStatus: "paid",
        fulfillStatus: "fulfilled",
        createdAt: "2026-12-25T04:05:00Z",
      });

      const onCompleted = vi.fn();
      const onOpenChange = vi.fn();
      const { rerender } = render(
        <OiOiGroupBuyJoinDialog
          open={true}
          onOpenChange={onOpenChange}
          target={target}
          onCompleted={(...args) => onCompleted(...args)}
        />,
      );

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(mocks.joinGroupBuyOrder).toHaveBeenCalledTimes(1);

      // 模拟父组件在 1 秒时因代理状态轮询重渲染并传入新的内联 onCompleted
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      rerender(
        <OiOiGroupBuyJoinDialog
          open={true}
          onOpenChange={onOpenChange}
          target={target}
          onCompleted={(...args) => onCompleted(...args)}
        />,
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });

      expect(mocks.getOrder).toHaveBeenCalledWith("ORD-INVITEE-AUTO-1");
      expect(mocks.toastSuccess).toHaveBeenCalledWith(
        "oioiAccount.groupCompletedReturningHomeToast",
      );
      expect(onOpenChange).not.toHaveBeenCalledWith(false);
      expect(mocks.launchCelebrationFireworks).not.toHaveBeenCalled();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });

      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(onCompleted).toHaveBeenCalledTimes(1);
      expect(mocks.launchCelebrationFireworks).toHaveBeenCalledWith(
        "group_done",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("auto-polls invited group buy to completion every 3s even when parent rerenders every second", async () => {
    vi.useFakeTimers();
    try {
      const invited = makeGroupBuy({
        groupNo: "CXG202612250004",
        status: "invited",
        inviteeUserId: 30,
        inviteeDisplayName: "好友B",
        inviteVersion: 1,
      });
      const completed = makeGroupBuy({
        ...invited,
        status: "completed",
        inviteePayStatus: "paid",
      });
      mocks.getGroupBuy
        .mockResolvedValueOnce(invited)
        .mockResolvedValueOnce(completed);

      const onUpdated = vi.fn();
      const onOpenChange = vi.fn();
      const onCompletedReturnHome = vi.fn();
      const { rerender } = render(
        <OiOiGroupBuyInviteDialog
          open={true}
          onOpenChange={onOpenChange}
          groupBuy={invited}
          onGroupBuyUpdated={(next) => onUpdated(next)}
          onCompletedReturnHome={onCompletedReturnHome}
        />,
      );

      // 打开弹窗立即同步第 1 次进度
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(mocks.getGroupBuy).toHaveBeenCalledTimes(1);
      expect(mocks.getGroupBuy).toHaveBeenCalledWith("CXG202612250004");

      // 每秒重渲染一次并传入新的内联 onGroupBuyUpdated
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      rerender(
        <OiOiGroupBuyInviteDialog
          open={true}
          onOpenChange={onOpenChange}
          groupBuy={invited}
          onGroupBuyUpdated={(next) => onUpdated(next)}
          onCompletedReturnHome={onCompletedReturnHome}
        />,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      rerender(
        <OiOiGroupBuyInviteDialog
          open={true}
          onOpenChange={onOpenChange}
          groupBuy={invited}
          onGroupBuyUpdated={(next) => onUpdated(next)}
          onCompletedReturnHome={onCompletedReturnHome}
        />,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });

      expect(mocks.getGroupBuy).toHaveBeenCalledTimes(2);
      expect(onUpdated).toHaveBeenCalledWith(completed);
      expect(mocks.toastSuccess).toHaveBeenCalledWith(
        "oioiAccount.groupCompletedReturningHomeToast",
      );
      expect(mocks.launchCelebrationFireworks).toHaveBeenCalledWith(
        "group_done",
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });

      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(onCompletedReturnHome).toHaveBeenCalledWith(completed);
      expect(mocks.launchCelebrationFireworks).toHaveBeenCalledWith(
        "group_done",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("auto-detects leader group payment waiting_group on window focus and opens invite modal without manual click", async () => {
    vi.useFakeTimers();
    try {
      const gb = makeGroupBuy({
        groupNo: "CXG202612250005",
        status: "awaiting_invite",
      });
      mocks.listPlans.mockResolvedValue({
        currency: "CNY",
        paymentAvailable: true,
        paymentUnavailableReason: "",
        availablePayChannels: ["wxpay", "alipay"],
        items: [
          {
            id: 2,
            code: "diamond-monthly",
            name: "钻石月卡",
            description: "主力推荐",
            planType: "subscription",
            quotaCents: 48000,
            quotaUsd: 480,
            amountFen: 25800,
            amount: "258.00",
            badge: "推荐",
            sortOrder: 1,
            enabled: true,
            newapiPlanId: 102,
            unlimitedQuota: false,
            totalQuotaUnits: 240000000,
            durationUnit: "month",
            durationValue: 1,
            groupBuyEnabled: true,
            groupBuyDiscountBps: 9000,
            groupBuySize: 2,
            groupBuyAmountFen: 23220,
            groupBuyAmount: "232.20",
            groupBuyExpireHours: 24,
            groupBuyRefundFeeBps: 500,
          },
        ],
      });
      mocks.createGroupBuy.mockResolvedValue({
        groupBuy: makeGroupBuy({
          groupNo: gb.groupNo,
          status: "pending_leader_pay",
        }),
        order: {
          orderNo: "ORD-LEADER-AUTO-1",
          planId: 2,
          planCode: "diamond-monthly",
          planName: "钻石月卡",
          planType: "subscription",
          quotaCents: 48000,
          quotaUsd: 480,
          quotaUnits: 240000000,
          amountFen: 23220,
          amount: "232.20",
          provider: "dulupay",
          payStatus: "pending",
          fulfillStatus: "pending",
          createdAt: "2026-12-25T04:00:00Z",
        },
        orderNo: "ORD-LEADER-AUTO-1",
        paymentUrl: "https://pay.example.test/leader-auto",
        checkoutMode: "qrcode",
        payChannel: "wxpay",
        qrCodeUrl: "weixin://wxpay/bizpayurl?pr=LEADERAUTO",
        payUrl: "https://pay.example.test/leader-auto",
        payStatus: "pending",
        fulfillStatus: "pending",
        amountFen: 23220,
        amount: "232.20",
        createdAt: "2026-12-25T04:00:00Z",
      });
      mocks.getOrder.mockResolvedValue({
        orderNo: "ORD-LEADER-AUTO-1",
        planId: 2,
        planCode: "diamond-monthly",
        planName: "钻石月卡",
        planType: "subscription",
        quotaCents: 48000,
        quotaUsd: 480,
        quotaUnits: 240000000,
        amountFen: 23220,
        amount: "232.20",
        provider: "dulupay",
        payStatus: "paid",
        fulfillStatus: "waiting_group",
        groupBuyNo: gb.groupNo,
        createdAt: "2026-12-25T04:00:00Z",
      });
      mocks.getGroupBuy.mockResolvedValue(gb);

      const onSubUpdated = vi.fn();
      const { rerender } = render(
        <OiOiTopUpDialog
          open={true}
          onOpenChange={vi.fn()}
          subscription={null}
          onSubscriptionUpdated={(sub, bal) => onSubUpdated(sub, bal)}
        />,
      );

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      const groupBtn = screen.getByRole("button", {
        name: /oioiAccount\.subGroupBuyButton:discount=9折/,
      });
      fireEvent.click(groupBtn);
      expect(mocks.createGroupBuy).not.toHaveBeenCalled();
      act(() => {
        vi.advanceTimersByTime(GROUP_BUY_RULES_CONFIRM_SECONDS * 1000);
      });
      await act(async () => {
        fireEvent.click(screen.getByTestId("group-buy-rules-confirm-btn"));
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(mocks.createGroupBuy).toHaveBeenCalledTimes(1);

      // 重渲染并触发窗口 focus（切回前台立即查询）
      rerender(
        <OiOiTopUpDialog
          open={true}
          onOpenChange={vi.fn()}
          subscription={null}
          onSubscriptionUpdated={(sub, bal) => onSubUpdated(sub, bal)}
        />,
      );
      await act(async () => {
        window.dispatchEvent(new Event("focus"));
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(mocks.getOrder).toHaveBeenCalledWith("ORD-LEADER-AUTO-1");
      expect(mocks.launchCelebrationFireworks).toHaveBeenCalledWith(
        "group_paid",
      );
      expect(mocks.getGroupBuy).toHaveBeenCalledWith(gb.groupNo);
    } finally {
      vi.useRealTimers();
    }
  });

  it("auto-looks up invitee user after debounce, clears stale preview on edit, and avoids duplicate manual request", async () => {
    vi.useFakeTimers();
    try {
      const gb = makeGroupBuy({
        groupNo: "GRP-AUTO-LOOKUP",
        status: "awaiting_invite",
      });
      mocks.getGroupBuy.mockResolvedValue(gb);
      mocks.lookupGroupBuyUser.mockImplementation(async (raw: string) => ({
        userId: Number(raw),
        displayName: `好友${raw}`,
        maskedUsername: `fr***${raw}`,
        avatarInitial: "F",
      }));

      render(
        <OiOiGroupBuyInviteDialog
          open={true}
          onOpenChange={vi.fn()}
          groupBuy={gb}
        />,
      );

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      const input = screen.getByPlaceholderText(
        "oioiAccount.groupLookupPlaceholder",
      );
      const lookupBtn = screen.getByRole("button", {
        name: "oioiAccount.groupLookupBtn",
      });

      // 宽屏左右分栏：左侧为头像舞台与成团限制，右侧为剩余时间与搜索用户入口
      const leftPane = screen.getByTestId("group-invite-left-pane");
      const rightPane = screen.getByTestId("group-invite-right-pane");
      expect(
        within(leftPane).getByTestId("group-buy-avatar-stage"),
      ).toBeInTheDocument();
      expect(
        within(leftPane).getByText(/oioiAccount\.groupRefundRuleHint/),
      ).toBeInTheDocument();
      expect(
        within(rightPane).getByText("oioiAccount.groupCountdownLabel"),
      ).toBeInTheDocument();
      expect(
        within(rightPane).getByPlaceholderText(
          "oioiAccount.groupLookupPlaceholder",
        ),
      ).toBe(input);
      expect(
        within(rightPane).getByRole("button", {
          name: "oioiAccount.groupLookupBtn",
        }),
      ).toBe(lookupBtn);

      // 待邀请状态展示头像舞台与圆形 + 号空位，点击可聚焦好友 ID 输入框
      fireEvent.click(screen.getByTestId("group-invite-plus-slot"));
      expect(document.activeElement).toBe(input);

      // 空输入手动点击仍提示 empty error
      fireEvent.click(lookupBtn);
      expect(
        screen.getByText("oioiAccount.groupLookupEmptyError"),
      ).toBeInTheDocument();

      // 输入 "6" 后 100ms 内继续输入 "69"，防抖后仅请求 "69" 一次
      fireEvent.change(input, { target: { value: "6" } });
      expect(
        screen.queryByText("oioiAccount.groupLookupEmptyError"),
      ).not.toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      fireEvent.change(input, { target: { value: "69" } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(GROUP_LOOKUP_DEBOUNCE_MS);
        await Promise.resolve();
      });

      expect(mocks.lookupGroupBuyUser).toHaveBeenCalledTimes(1);
      expect(mocks.lookupGroupBuyUser).toHaveBeenCalledWith("69");
      expect(screen.getByTestId("group-lookup-preview")).toHaveTextContent(
        "好友69",
      );

      // 修改输入为 "70" 后立即清空旧预览，手动点击「查询用户」取消防抖定时器不重复请求
      fireEvent.change(input, { target: { value: "70" } });
      expect(
        screen.queryByTestId("group-lookup-preview"),
      ).not.toBeInTheDocument();
      await act(async () => {
        fireEvent.click(lookupBtn);
        await Promise.resolve();
      });
      expect(mocks.lookupGroupBuyUser).toHaveBeenCalledTimes(2);
      expect(mocks.lookupGroupBuyUser).toHaveBeenLastCalledWith("70");
      expect(screen.getByTestId("group-lookup-preview")).toHaveTextContent(
        "好友70",
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(GROUP_LOOKUP_DEBOUNCE_MS);
      });
      expect(mocks.lookupGroupBuyUser).toHaveBeenCalledTimes(2);

      // 清空输入不展示空输入错误、不发起请求
      fireEvent.change(input, { target: { value: "   " } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(GROUP_LOOKUP_DEBOUNCE_MS);
      });
      expect(
        screen.queryByTestId("group-lookup-preview"),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText("oioiAccount.groupLookupEmptyError"),
      ).not.toBeInTheDocument();
      expect(mocks.lookupGroupBuyUser).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows Resend invite button on invited seat card for leader with 10s cooldown and hides it in other states", async () => {
    vi.useFakeTimers();
    try {
      const invitedGb = makeGroupBuy({
        groupNo: "GRP-RESEND-1",
        status: "invited",
        inviteeUserId: 30,
        inviteeDisplayName: "好友B",
        inviteePayStatus: "pending",
        inviteVersion: 1,
        myRole: "leader",
      });
      mocks.getGroupBuy.mockResolvedValue(invitedGb);
      mocks.inviteGroupBuyUser.mockResolvedValue({
        groupBuy: { ...invitedGb, inviteVersion: 2 },
        invitee: {
          userId: 30,
          displayName: "好友B",
          maskedUsername: "fr***B",
          avatarInitial: "B",
        },
      });

      const { rerender } = render(
        <OiOiGroupBuyInviteDialog
          open={true}
          onOpenChange={vi.fn()}
          groupBuy={invitedGb}
        />,
      );

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(screen.getByTestId("group-buy-avatar-stage")).toBeInTheDocument();
      expect(
        screen.queryByTestId("group-invite-plus-slot"),
      ).not.toBeInTheDocument();
      const resendBtn = screen.getByRole("button", {
        name: "oioiAccount.groupResendInviteBtn",
      });
      expect(resendBtn).toBeEnabled();

      await act(async () => {
        fireEvent.click(resendBtn);
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(mocks.inviteGroupBuyUser).toHaveBeenCalledWith("GRP-RESEND-1", 30);
      expect(mocks.toastSuccess).toHaveBeenCalledWith(
        "oioiAccount.groupInviteResentToast:user=好友B",
      );

      // 进入 10s 冷却并禁用
      const coolingBtn = screen.getByRole("button", {
        name: `oioiAccount.groupResendInviteCooldown:seconds=${GROUP_RESEND_COOLDOWN_SECONDS}`,
      });
      expect(coolingBtn).toBeDisabled();

      // 推进 10s 后恢复可用
      await act(async () => {
        await vi.advanceTimersByTimeAsync(GROUP_RESEND_COOLDOWN_SECONDS * 1000);
      });
      expect(
        screen.getByRole("button", {
          name: "oioiAccount.groupResendInviteBtn",
        }),
      ).toBeEnabled();

      // awaiting_invite / completed / expired / invitee 均不显示「再次发送」
      for (const hiddenGb of [
        makeGroupBuy({
          groupNo: "GRP-RESEND-AWAIT",
          status: "awaiting_invite",
        }),
        makeGroupBuy({
          groupNo: "GRP-RESEND-DONE",
          status: "completed",
          inviteeUserId: 30,
          inviteePayStatus: "paid",
        }),
        makeGroupBuy({
          groupNo: "GRP-RESEND-EXP",
          status: "expired",
          inviteeUserId: 30,
        }),
        makeGroupBuy({
          groupNo: "GRP-RESEND-INVITEE",
          status: "invited",
          inviteeUserId: 30,
          myRole: "invitee",
        }),
      ]) {
        mocks.getGroupBuy.mockResolvedValue(hiddenGb);
        rerender(
          <OiOiGroupBuyInviteDialog
            open={true}
            onOpenChange={vi.fn()}
            groupBuy={hiddenGb}
          />,
        );
        expect(
          screen.queryByRole("button", {
            name: /oioiAccount\.groupResendInvite/,
          }),
        ).not.toBeInTheDocument();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("flushes return-home and subscription refresh when leader closes invite dialog early after completion", async () => {
    vi.useFakeTimers();
    try {
      const invited = makeGroupBuy({
        groupNo: "GRP-EARLY-CLOSE",
        status: "invited",
        inviteeUserId: 30,
        inviteeDisplayName: "好友B",
        inviteVersion: 1,
      });
      const completed = makeGroupBuy({
        ...invited,
        status: "completed",
        inviteePayStatus: "paid",
      });
      mocks.getGroupBuy.mockResolvedValueOnce(completed);

      const onOpenChange = vi.fn();
      const onCompletedReturnHome = vi.fn();
      render(
        <OiOiGroupBuyInviteDialog
          open={true}
          onOpenChange={onOpenChange}
          groupBuy={invited}
          onCompletedReturnHome={onCompletedReturnHome}
        />,
      );

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      // 成团立即放烟花，提前点关闭按钮也会完整触发回首页刷新
      expect(mocks.launchCelebrationFireworks).toHaveBeenCalledWith(
        "group_done",
      );
      expect(onCompletedReturnHome).not.toHaveBeenCalled();

      fireEvent.click(
        screen.getByRole("button", { name: "oioiAccount.subClose" }),
      );
      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(onCompletedReturnHome).toHaveBeenCalledWith(completed);
    } finally {
      vi.useRealTimers();
    }
  });

  it("celebrates tracked leader group completion in background on Home without replaying historical completed groups", async () => {
    vi.useFakeTimers();
    try {
      const historicalCompleted = makeGroupBuy({
        groupNo: "GRP-OLD-DONE",
        status: "completed",
        inviteePayStatus: "paid",
        planName: "历史月卡",
      });
      const activeLeaderGroup = makeGroupBuy({
        groupNo: "GRP-BG-TRACK",
        status: "invited",
        inviteeUserId: 30,
        planName: "钻石月卡",
      });
      const completedLeaderGroup = makeGroupBuy({
        ...activeLeaderGroup,
        status: "completed",
        inviteePayStatus: "paid",
      });

      mocks.getPortalInbox.mockResolvedValue({
        email: "leader@example.com",
        emailVerified: true,
        broadcasts: [],
        tickets: [],
        groupInvites: [],
        groupExpiredNotices: [],
        unreadCount: 0,
        origin: "https://oioiart.com",
      });
      mocks.listGroupBuys
        .mockResolvedValueOnce([historicalCompleted, activeLeaderGroup])
        .mockResolvedValueOnce([historicalCompleted, completedLeaderGroup])
        .mockResolvedValueOnce([historicalCompleted, completedLeaderGroup]);

      trackPendingLeaderGroupBuy("GRP-BG-TRACK");
      const onSubscriptionUpdated = vi.fn();
      const queryClient = createTestQueryClient();
      render(
        <QueryClientProvider client={queryClient}>
          <OiOiAnnouncementNotice
            enabled={true}
            originHint="https://oioiart.com"
            onSubscriptionUpdated={onSubscriptionUpdated}
          />
        </QueryClientProvider>,
      );

      // 首次 seed：不给历史旧成团单放烟花，只追踪进行中的团长单
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
        await Promise.resolve();
        await Promise.resolve();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(mocks.listGroupBuys).toHaveBeenCalledTimes(1);
      expect(mocks.launchCelebrationFireworks).not.toHaveBeenCalled();

      // 推进 5 秒后台轮询检测到成团：立即放烟花 + toast + 刷新首页额度
      await act(async () => {
        await vi.advanceTimersByTimeAsync(LEADER_GROUP_POLL_INTERVAL_MS);
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(mocks.launchCelebrationFireworks).toHaveBeenCalledTimes(1);
      expect(mocks.launchCelebrationFireworks).toHaveBeenCalledWith(
        "group_done",
      );
      expect(mocks.toastSuccess).toHaveBeenCalledWith(
        "oioiAccount.groupLeaderCompletedBgToast:plan=钻石月卡",
      );
      expect(onSubscriptionUpdated).toHaveBeenCalledTimes(1);

      // 再次推进 5 秒不再重复放烟花
      await act(async () => {
        await vi.advanceTimersByTimeAsync(LEADER_GROUP_POLL_INTERVAL_MS);
        await Promise.resolve();
      });
      expect(mocks.launchCelebrationFireworks).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders Pay to Open and Cancel Group actions for pending_leader_pay without 00:00:00 or Paid state", async () => {
    const pendingGroup: OiOiGroupBuyView = {
      id: 99,
      groupNo: "CXG20261226PENDING01",
      planId: 1,
      planCode: "trial-monthly",
      planName: "体验月卡",
      leaderUserId: 1,
      leaderDisplayName: "管理员",
      leaderOrderNo: "CX20261226LEADER001",
      originalAmountFen: 1000,
      originalAmount: "10.00",
      groupAmountFen: 900,
      groupAmount: "9.00",
      discountBps: 9000,
      groupSize: 2,
      expireHours: 24,
      refundFeeBps: 500,
      refundFeeFen: 45,
      refundFeeAmount: "0.45",
      refundableAmountFen: 855,
      refundableAmount: "8.55",
      status: "pending_leader_pay",
      remainingSeconds: 0,
      refundStatus: "none",
      myRole: "leader",
      leaderPayStatus: "pending",
      leaderFulfillStatus: "pending",
      inviteVersion: 0,
      createdAt: "2026-12-26T10:00:00Z",
      updatedAt: "2026-12-26T10:00:00Z",
    };
    const onResumeLeaderPay = vi.fn();
    const onGroupBuyUpdated = vi.fn();
    mocks.cancelGroupBuy.mockResolvedValue({
      ...pendingGroup,
      status: "cancelled",
    });

    render(
      <OiOiGroupBuyInviteDialog
        open={true}
        onOpenChange={vi.fn()}
        groupBuy={pendingGroup}
        onResumeLeaderPay={onResumeLeaderPay}
        onGroupBuyUpdated={onGroupBuyUpdated}
      />,
    );

    expect(
      screen.getByTestId("group-pending-leader-pay-card"),
    ).toBeInTheDocument();
    expect(screen.queryByText("00:00:00")).toBeNull();
    expect(screen.queryByText("oioiAccount.groupSeatPaid")).toBeNull();
    expect(
      screen.getByText("oioiAccount.groupStageHeadlinePendingPay"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("oioiAccount.groupSeatYouPaying"),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.groupPayOpenBtn" }),
    );
    await waitFor(() => {
      expect(onResumeLeaderPay).toHaveBeenCalledTimes(1);
      expect(onResumeLeaderPay).toHaveBeenCalledWith(pendingGroup);
    });

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.groupCancelBtn" }),
    );
    await waitFor(() => {
      expect(mocks.cancelGroupBuy).toHaveBeenCalledWith(pendingGroup.groupNo);
      expect(onGroupBuyUpdated).toHaveBeenCalledWith({
        ...pendingGroup,
        status: "cancelled",
      });
    });
    expect(
      await screen.findByTestId("group-cancelled-card"),
    ).toBeInTheDocument();
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "oioiAccount.groupCancelledToast",
    );
  });
});
