import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TicketsPage } from "@/components/oioi/TicketsPage";
import { resetOiOiAnnouncementMemoryCacheForTests } from "@/lib/oioiAnnouncement";
import type { OiOiPortalInboxView } from "@/lib/api/oioiAccount";

const mocks = vi.hoisted(() => ({
  getPortalInbox: vi.fn<() => Promise<OiOiPortalInboxView>>(),
  markPortalInboxRead: vi.fn(),
  getSession: vi.fn(),
  joinGroupBuyOrder: vi.fn(),
  getOrder: vi.fn(),
  openPaymentWindow: vi.fn(),
  closePaymentWindow: vi.fn(),
  openPaymentUrl: vi.fn(),
  submitGroupBuyRefundTicket: vi.fn(),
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
  EMAIL_VERIFICATION_REQUIRED_PREFIX: "EMAIL_VERIFICATION_REQUIRED:",
  oioiAccountApi: {
    getPortalInbox: mocks.getPortalInbox,
    markPortalInboxRead: mocks.markPortalInboxRead,
    getSession: mocks.getSession,
    joinGroupBuyOrder: mocks.joinGroupBuyOrder,
    getOrder: mocks.getOrder,
    openPaymentWindow: mocks.openPaymentWindow,
    closePaymentWindow: mocks.closePaymentWindow,
    openPaymentUrl: mocks.openPaymentUrl,
    submitGroupBuyRefundTicket: mocks.submitGroupBuyRefundTicket,
  },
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

function makeInboxWithInvite(): OiOiPortalInboxView {
  return {
    origin: "https://oioiart.com",
    unreadCount: 1,
    email: "friend@example.com",
    emailVerified: true,
    tickets: [],
    broadcasts: [],
    groupInvites: [
      {
        id: "group_invite:CXG202612250088:1",
        groupNo: "CXG202612250088",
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
        createdAt: "2026-12-25T07:50:00Z",
      },
    ],
    groupExpiredNotices: [],
  };
}

describe("TicketsPage group-buy invites & read loop fix", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    resetOiOiAnnouncementMemoryCacheForTests();
    mocks.getSession.mockResolvedValue({
      authenticated: true,
      origin: "https://oioiart.com",
    });
    mocks.openPaymentWindow.mockResolvedValue(true);
    mocks.closePaymentWindow.mockResolvedValue(true);
    mocks.openPaymentUrl.mockResolvedValue(true);
    mocks.markPortalInboxRead.mockResolvedValue({ unreadCount: 1 });
    mocks.joinGroupBuyOrder.mockResolvedValue({
      groupBuy: {
        id: 1,
        groupNo: "CXG202612250088",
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
        leaderOrderNo: "ORD-L",
        inviteVersion: 1,
        myRole: "invitee",
        status: "invited",
        remainingSeconds: 3600,
        refundStatus: "none",
        createdAt: "2026-12-25T07:50:00Z",
        updatedAt: "2026-12-25T07:50:00Z",
      },
      order: {
        orderNo: "ORD-JOIN-88",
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
        createdAt: "2026-12-25T08:00:00Z",
      },
      orderNo: "ORD-JOIN-88",
      paymentUrl: "https://pay.example.test/join-88",
      checkoutMode: "qrcode",
      payChannel: "wxpay",
      qrCodeUrl: "weixin://wxpay/bizpayurl?pr=JOIN88",
      payUrl: "https://pay.example.test/join-88",
      payStatus: "pending",
      fulfillStatus: "pending",
      amountFen: 23220,
      amount: "232.20",
      createdAt: "2026-12-25T08:00:00Z",
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("shows invite banner on submit tab, renders invite cards on inbox tab without markPortalInboxRead loop, and opens join dialog", async () => {
    mocks.getPortalInbox.mockResolvedValue(makeInboxWithInvite());

    render(
      <TicketsPage
        authenticated={true}
        initialTab="submit"
        onRequestLogin={vi.fn()}
      />,
    );

    expect(
      await screen.findByTestId("tickets-submit-group-banner"),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: "oioiTickets.groupInviteBannerViewInbox",
      }),
    );

    expect(
      await screen.findByTestId("tickets-group-invites"),
    ).toBeInTheDocument();
    expect(screen.queryByText("oioiTickets.emptyTitle")).toBeNull();
    expect(screen.getByText(/CXG202612250088/)).toBeInTheDocument();

    // Pending group invites must not trigger markPortalInboxRead auto-loop.
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(mocks.markPortalInboxRead).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", {
        name: "oioiAnnouncement.groupInviteAccept:amount=232.20",
      }),
    );
    await waitFor(() => {
      expect(mocks.joinGroupBuyOrder).toHaveBeenCalledWith("CXG202612250088", {
        payChannel: "wxpay",
        checkoutMode: "qrcode",
      });
    });
    expect(await screen.findByTestId("oioi-qr-svg")).toBeInTheDocument();
  });
});
