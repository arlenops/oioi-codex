import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OiOiQrCode } from "@/components/oioi/OiOiQrCode";
import { OiOiInAppCheckoutPanel } from "@/components/oioi/OiOiInAppCheckoutPanel";
import { OiOiGroupBuyInviteDialog } from "@/components/oioi/OiOiGroupBuyInviteDialog";
import { OiOiTopUpDialog } from "@/components/oioi/OiOiTopUpDialog";
import { OiOiAnnouncementNotice } from "@/components/oioi/OiOiAnnouncementDialog";
import { resetOiOiAnnouncementMemoryCacheForTests } from "@/lib/oioiAnnouncement";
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
      i18n: { language: "zh", resolvedLanguage: "zh" },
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
    fireEvent.click(groupBtn);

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
      expect(mocks.launchCelebrationFireworks).toHaveBeenCalledWith(
        "group_done",
      );
      expect(onSubscriptionUpdated).toHaveBeenCalled();
    });
  });
});
