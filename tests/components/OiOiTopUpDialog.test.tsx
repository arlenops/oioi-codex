import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GROUP_BUY_RULES_CONFIRM_SECONDS } from "@/components/oioi/OiOiGroupBuyRulesConfirmDialog";
import {
  OiOiTopUpDialog,
  resolvePlanTierStyle,
  splitPlanDescription,
} from "@/components/oioi/OiOiTopUpDialog";
import type {
  OiOiCodexOrderView,
  OiOiCodexPlan,
  OiOiCodexPlansView,
  OiOiPortalInvitesView,
  OiOiSubscriptionSummary,
} from "@/lib/api/oioiAccount";

const mocks = vi.hoisted(() => ({
  listPlans: vi.fn<() => Promise<OiOiCodexPlansView>>(),
  listOrders: vi.fn<() => Promise<OiOiCodexOrderView[]>>(),
  listGroupBuys: vi.fn(),
  createOrder: vi.fn(),
  createGroupBuy: vi.fn(),
  getGroupBuy: vi.fn(),
  orderPaySession: vi.fn(),
  getOrder: vi.fn<(orderNo: string) => Promise<OiOiCodexOrderView>>(),
  openPaymentUrl: vi.fn<(url: string) => Promise<boolean>>(),
  openPaymentWindow: vi.fn<(url: string) => Promise<boolean>>(),
  closePaymentWindow: vi.fn<() => Promise<boolean>>(),
  lookupGroupBuyUser: vi.fn(),
  inviteGroupBuyUser: vi.fn(),
  cancelGroupBuy: vi.fn(),
  joinGroupBuyOrder: vi.fn(),
  submitGroupBuyRefundTicket: vi.fn(),
  getPortalInvites: vi.fn<() => Promise<OiOiPortalInvitesView>>(),
  openExternal: vi.fn<(url: string) => Promise<void>>(),
  toastSuccess: vi.fn<(msg: string) => void>(),
  toastError: vi.fn<(msg: string) => void>(),
  launchCelebrationFireworks: vi.fn<(variant?: string) => void>(),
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
    getPortalInvites: mocks.getPortalInvites,
  },
}));

vi.mock("@/lib/api", () => ({
  settingsApi: {
    openExternal: mocks.openExternal,
  },
}));

vi.mock("@/lib/toast", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
  },
}));

vi.mock("@/utils/celebrationFireworks", () => ({
  launchCelebrationFireworks: mocks.launchCelebrationFireworks,
}));

function makePlan(overrides: Partial<OiOiCodexPlan> = {}): OiOiCodexPlan {
  return {
    id: 1,
    code: "trial-weekly",
    name: "体验周卡",
    description: "适合新手尝鲜 可获得价值 10 刀的额度套餐，到期后自动清零。",
    planType: "subscription",
    categoryId: 1,
    categoryCode: "monthly",
    categoryName: "月付",
    quotaCents: 1000,
    quotaUsd: 10,
    amountFen: 1000,
    amount: "10.00",
    badge: "新手尝鲜",
    sortOrder: 10,
    enabled: true,
    newapiPlanId: 101,
    unlimitedQuota: false,
    totalQuotaUnits: 5000000,
    displayTotalQuotaCents: 1000,
    displayTotalQuotaUsd: 10,
    weeklyQuotaReset: false,
    weeklyQuotaCents: 0,
    weeklyQuotaUsd: 0,
    durationUnit: "day",
    durationValue: 7,
    ...overrides,
  };
}

function makeCategorizedCatalog(): OiOiCodexPlansView {
  return {
    currency: "CNY",
    paymentAvailable: true,
    paymentUnavailableReason: "",
    categories: [
      { id: 1, code: "monthly", name: "月付", badge: "", sortOrder: 10 },
      { id: 2, code: "quarterly", name: "季付", badge: "9折", sortOrder: 20 },
      {
        id: 3,
        code: "yearly",
        name: "年费",
        badge: "省2个月",
        sortOrder: 30,
      },
    ],
    items: [
      makePlan({
        id: 1,
        code: "trial-weekly",
        name: "体验周卡",
        categoryId: 1,
        newapiPlanId: 101,
        amountFen: 1000,
        amount: "10.00",
        displayTotalQuotaUsd: 10,
        quotaUsd: 10,
        weeklyQuotaReset: false,
        badge: "新手尝鲜",
      }),
      makePlan({
        id: 2,
        code: "diamond-monthly",
        name: "钻石月卡",
        categoryId: 1,
        newapiPlanId: 102,
        amountFen: 25800,
        amount: "258.00",
        displayTotalQuotaUsd: 480,
        quotaUsd: 480,
        weeklyQuotaReset: true,
        weeklyQuotaCents: 12000,
        weeklyQuotaUsd: 120,
        durationUnit: "month",
        durationValue: 1,
        badge: "工作推荐",
      }),
      makePlan({
        id: 3,
        code: "blackgold-monthly",
        name: "黑金月卡",
        categoryId: 1,
        newapiPlanId: 103,
        amountFen: 36800,
        amount: "368.00",
        displayTotalQuotaUsd: 800,
        quotaUsd: 800,
        weeklyQuotaReset: true,
        weeklyQuotaCents: 20000,
        weeklyQuotaUsd: 200,
        durationUnit: "month",
        durationValue: 1,
        badge: "性价比高",
      }),
      makePlan({
        id: 4,
        code: "pro-quarterly",
        name: "钻石季卡",
        categoryId: 2,
        categoryCode: "quarterly",
        categoryName: "季付",
        newapiPlanId: 201,
        amountFen: 69600,
        amount: "696.00",
        displayTotalQuotaUsd: 1440,
        quotaUsd: 1440,
        durationUnit: "month",
        durationValue: 3,
        badge: "季付优惠",
      }),
      makePlan({
        id: 5,
        code: "flagship-yearly",
        name: "黑金年卡",
        categoryId: 3,
        categoryCode: "yearly",
        categoryName: "年费",
        newapiPlanId: 301,
        amountFen: 368000,
        amount: "3680.00",
        displayTotalQuotaUsd: 9600,
        quotaUsd: 9600,
        durationUnit: "year",
        durationValue: 1,
        badge: "年度旗舰",
      }),
    ],
  };
}

function makeSubscription(): OiOiSubscriptionSummary {
  return {
    hasActive: true,
    activeCount: 1,
    billingPreference: "subscription",
    unlimitedQuota: false,
    totalUsd: 10,
    usedUsd: 2,
    remainingUsd: 8,
    totalQuotaUnits: 5000000,
    usedQuotaUnits: 1000000,
    remainQuotaUnits: 4000000,
    quotaPerUnit: 500000,
    primaryPlanTitle: "体验周卡",
    primaryEndTime: 1893456000,
    activeSubscriptions: [
      {
        id: 1,
        planId: 101,
        planTitle: "体验周卡",
        status: "active",
        startTime: 1700000000,
        endTime: 1893456000,
        lastResetTime: 1700000000,
        nextResetTime: 0,
        amountTotalUnits: 5000000,
        amountUsedUnits: 1000000,
        amountRemainUnits: 4000000,
        totalUsd: 10,
        usedUsd: 2,
        remainingUsd: 8,
        unlimitedQuota: false,
        weeklyQuotaReset: false,
        quotaResetPeriod: "never",
        allowWalletOverflow: false,
      },
    ],
  };
}

function makeOrder(
  overrides: Partial<OiOiCodexOrderView> = {},
): OiOiCodexOrderView {
  return {
    orderNo: "ORD-20261219-001",
    planId: 3,
    planCode: "blackgold-monthly",
    planName: "黑金月卡",
    planType: "subscription",
    quotaCents: 80000,
    quotaUsd: 800,
    quotaUnits: 400000000,
    unlimitedQuota: false,
    amountFen: 36800,
    amount: "368.00",
    durationUnit: "month",
    durationValue: 1,
    provider: "dulupay",
    payStatus: "pending",
    fulfillStatus: "pending",
    createdAt: "2026-12-19T03:00:00Z",
    ...overrides,
  };
}

describe("OiOiTopUpDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    mocks.listOrders.mockResolvedValue([]);
    mocks.listGroupBuys.mockResolvedValue([]);
    mocks.openExternal.mockResolvedValue(undefined);
    mocks.openPaymentUrl.mockResolvedValue(true);
    mocks.openPaymentWindow.mockResolvedValue(true);
    mocks.closePaymentWindow.mockResolvedValue(true);
  });

  afterEach(() => {
    cleanup();
  });

  it("renders dynamic category capsules, switches categories, and applies badge colors", async () => {
    mocks.listPlans.mockResolvedValue(makeCategorizedCatalog());

    render(
      <OiOiTopUpDialog
        open={true}
        onOpenChange={vi.fn()}
        subscription={makeSubscription()}
        onSubscriptionUpdated={vi.fn()}
      />,
    );

    const monthlyTab = await screen.findByRole("tab", { name: /月付/ });
    const quarterlyTab = screen.getByRole("tab", { name: /季付/ });
    const yearlyTab = screen.getByRole("tab", { name: /年费/ });

    expect(monthlyTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("9折").className).toContain("bg-emerald-500");
    expect(screen.getByText("省2个月").className).toContain("from-[#fbe094]");

    expect(screen.getByText("体验周卡")).toBeTruthy();
    expect(screen.getByText("钻石月卡")).toBeTruthy();
    expect(screen.getByText("黑金月卡")).toBeTruthy();
    expect(screen.queryByText("钻石季卡")).toBeNull();

    const header = screen.getByTestId("topup-dialog-header");
    expect(
      within(header).getByRole("tablist", {
        name: "oioiAccount.subCategoryTabList",
      }),
    ).toBeTruthy();

    fireEvent.click(quarterlyTab);
    expect(quarterlyTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("钻石季卡")).toBeTruthy();
    expect(screen.queryByText("体验周卡")).toBeNull();

    fireEvent.click(yearlyTab);
    expect(screen.getByText("黑金年卡")).toBeTruthy();
    expect(screen.queryByText("钻石季卡")).toBeNull();

    fireEvent.click(
      screen.getByRole("tab", { name: "oioiAccount.subTabOrders" }),
    );
    expect(
      within(header).queryByRole("tablist", {
        name: "oioiAccount.subCategoryTabList",
      }),
    ).toBeNull();
  });

  it("appends an Other category tab when uncategorized plans coexist with categories", async () => {
    const catalog = makeCategorizedCatalog();
    catalog.items.push(
      makePlan({
        id: 99,
        code: "special-pack",
        name: "限定体验包",
        categoryId: 0,
        categoryCode: "",
        categoryName: "",
        newapiPlanId: 999,
      }),
    );
    mocks.listPlans.mockResolvedValue(catalog);

    render(
      <OiOiTopUpDialog
        open={true}
        onOpenChange={vi.fn()}
        subscription={null}
        onSubscriptionUpdated={vi.fn()}
      />,
    );

    const otherTab = await screen.findByRole("tab", {
      name: "oioiAccount.subCategoryOther",
    });
    expect(screen.queryByText("限定体验包")).toBeNull();

    fireEvent.click(otherTab);
    expect(screen.getByText("限定体验包")).toBeTruthy();
    expect(screen.queryByText("黑金月卡")).toBeNull();
  });

  it("hides category capsules and shows all plans when categories array is empty", async () => {
    const catalog = makeCategorizedCatalog();
    catalog.categories = [];
    mocks.listPlans.mockResolvedValue(catalog);

    render(
      <OiOiTopUpDialog
        open={true}
        onOpenChange={vi.fn()}
        subscription={null}
        onSubscriptionUpdated={vi.fn()}
      />,
    );

    expect(await screen.findByText("体验周卡")).toBeTruthy();
    expect(screen.getByText("钻石季卡")).toBeTruthy();
    expect(screen.getByText("黑金年卡")).toBeTruthy();
    expect(
      screen.queryByRole("tablist", { name: "oioiAccount.subCategoryTabList" }),
    ).toBeNull();
  });

  it("shows tier styles, unit cost, owned badge, and weekly quota specs accurately", async () => {
    mocks.listPlans.mockResolvedValue(makeCategorizedCatalog());

    render(
      <OiOiTopUpDialog
        open={true}
        onOpenChange={vi.fn()}
        subscription={makeSubscription()}
        onSubscriptionUpdated={vi.fn()}
      />,
    );

    const blackGoldHeading = await screen.findByText("黑金月卡");
    const blackGoldCard = blackGoldHeading.closest("[data-plan-tier]");
    const diamondCard = screen
      .getByText("钻石月卡")
      .closest("[data-plan-tier]");
    const standardCard = screen
      .getByText("体验周卡")
      .closest("[data-plan-tier]");

    expect(blackGoldCard?.getAttribute("data-plan-tier")).toBe("blackgold");
    expect(blackGoldCard?.className).toContain("sub-card-blackgold");
    expect(
      blackGoldCard
        ?.querySelector("button")
        ?.className.includes("gold-recharge-btn"),
    ).toBe(true);

    expect(diamondCard?.getAttribute("data-plan-tier")).toBe("diamond");
    expect(diamondCard?.className).toContain("sub-card-diamond");

    expect(standardCard?.getAttribute("data-plan-tier")).toBe("standard");
    expect(
      standardCard?.textContent?.includes("oioiAccount.subOwnedBadge"),
    ).toBe(true);
    expect(
      standardCard?.textContent?.includes("oioiAccount.subSpecNoWeeklyLimit"),
    ).toBe(true);

    expect(
      blackGoldCard?.textContent?.includes(
        "oioiAccount.subUnitCostLabel:price=0.46",
      ),
    ).toBe(true);
    expect(
      blackGoldCard?.textContent?.includes(
        "oioiAccount.subSpecWeeklyQuotaRefresh",
      ),
    ).toBe(true);
    expect(
      screen.getByText("oioiAccount.subCurrentPlanPill:plan=体验周卡"),
    ).toBeTruthy();
  });

  it("completes real createOrder checkout and manual status check flow", async () => {
    const onSubscriptionUpdated = vi.fn();
    mocks.listPlans.mockResolvedValue(makeCategorizedCatalog());
    mocks.createOrder.mockResolvedValue({
      orderNo: "ORD-20261219-001",
      paymentUrl: "https://pay.example.com/checkout",
      checkoutMode: "qrcode",
      payChannel: "wxpay",
      qrCodeUrl: "weixin://wxpay/bizpayurl?pr=TEST123",
      payUrl: "https://pay.example.com/checkout",
      payStatus: "pending",
      fulfillStatus: "pending",
      planId: 3,
      planCode: "blackgold-monthly",
      planName: "黑金月卡",
      planType: "subscription",
      quotaCents: 80000,
      quotaUsd: 800,
      amountFen: 36800,
      amount: "368.00",
      createdAt: "2026-12-19T03:00:00Z",
    });
    const updatedSub = makeSubscription();
    mocks.getOrder.mockResolvedValue(
      makeOrder({
        payStatus: "paid",
        fulfillStatus: "fulfilled",
        subscription: updatedSub,
        balance: null,
      }),
    );

    render(
      <OiOiTopUpDialog
        open={true}
        onOpenChange={vi.fn()}
        subscription={null}
        onSubscriptionUpdated={onSubscriptionUpdated}
      />,
    );

    const buyBtn = await screen.findByRole("button", {
      name: "oioiAccount.subBuyButton:amount=368.00",
    });
    fireEvent.click(buyBtn);

    await waitFor(() => {
      expect(mocks.createOrder).toHaveBeenCalledWith(3, {
        payChannel: "wxpay",
        checkoutMode: "qrcode",
      });
    });
    expect(
      await screen.findByText("oioiAccount.subActiveOrderTitlePending"),
    ).toBeTruthy();
    expect(screen.getByTestId("oioi-qr-svg")).toBeTruthy();
    expect(
      within(screen.getByTestId("topup-dialog-header")).queryByRole("tablist", {
        name: "oioiAccount.subCategoryTabList",
      }),
    ).toBeNull();
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "oioiAccount.subCreatedPayToast",
    );

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.checkoutCheckPaidBtn" }),
    );
    await waitFor(() => {
      expect(mocks.getOrder).toHaveBeenCalledWith("ORD-20261219-001");
      expect(onSubscriptionUpdated).toHaveBeenCalledWith(updatedSub, null);
      expect(mocks.launchCelebrationFireworks).toHaveBeenCalledTimes(1);
      expect(mocks.launchCelebrationFireworks).toHaveBeenCalledWith("paid");
    });
    expect(
      await screen.findByText("oioiAccount.subActiveOrderTitleDone"),
    ).toBeTruthy();
  });

  it("handles orders tab, invoice ticket button, and invite button actions", async () => {
    const onOpenInvoiceTicket = vi.fn();
    const onOpenInvite = vi.fn();
    mocks.listPlans.mockResolvedValue(makeCategorizedCatalog());
    mocks.listOrders.mockResolvedValue([makeOrder()]);
    mocks.getPortalInvites.mockResolvedValue({
      origin: "https://oioiart.com",
      inviteCode: "CDX-999",
      inviteUrl: "https://oioibot.com/?ref=CDX-999",
      commissionRateBps: 500,
      commissionRechargeLimit: 3,
      inviteeCount: 1,
      rebateBalanceFen: 500,
      totalEarnedFen: 500,
      cashPayoutRatioBps: 5000,
      cashPayoutPreviewFen: 250,
      records: [],
    });

    const { rerender } = render(
      <OiOiTopUpDialog
        open={true}
        onOpenChange={vi.fn()}
        subscription={null}
        onSubscriptionUpdated={vi.fn()}
        onOpenInvoiceTicket={onOpenInvoiceTicket}
        onOpenInvite={onOpenInvite}
      />,
    );

    await screen.findByText("黑金月卡");

    const footer = screen.getByTestId("topup-dialog-footer");
    expect(
      within(footer).getByText("oioiAccount.subPaymentNotice"),
    ).toBeTruthy();
    expect(
      within(footer).getByRole("button", {
        name: "oioiAccount.subOpenInvoiceTicket",
      }),
    ).toBeTruthy();
    expect(
      within(footer).getByRole("button", {
        name: /oioiAccount\.subInviteButton/,
      }),
    ).toBeTruthy();
    expect(screen.queryByText("oioiAccount.subFooterInstant")).toBeNull();
    expect(screen.queryByText("oioiAccount.subFooterMethods")).toBeNull();
    expect(screen.queryByText("oioiAccount.subFooterCycleTip")).toBeNull();

    fireEvent.click(
      within(footer).getByRole("button", {
        name: "oioiAccount.subOpenInvoiceTicket",
      }),
    );
    expect(onOpenInvoiceTicket).toHaveBeenCalledTimes(1);

    fireEvent.click(
      within(footer).getByRole("button", {
        name: /oioiAccount\.subInviteButton/,
      }),
    );
    expect(onOpenInvite).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole("tab", { name: "oioiAccount.subTabOrders" }),
    );
    expect(
      await screen.findByText("oioiAccount.subOrdersCountPrefix:count=1"),
    ).toBeTruthy();
    expect(screen.getByText(/ORD-20261219-001/)).toBeTruthy();

    rerender(
      <OiOiTopUpDialog
        open={true}
        onOpenChange={vi.fn()}
        subscription={null}
        onSubscriptionUpdated={vi.fn()}
        onOpenInvoiceTicket={onOpenInvoiceTicket}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /oioiAccount\.subInviteButton/ }),
    );
    await waitFor(() => {
      expect(mocks.getPortalInvites).toHaveBeenCalledTimes(1);
    });
    expect(
      await screen.findByDisplayValue("https://oioibot.com/?ref=CDX-999"),
    ).toBeTruthy();
    expect(mocks.openExternal).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", {
        name: "oioiAccount.inviteModalApplyRebate",
      }),
    );
    expect(onOpenInvoiceTicket).toHaveBeenCalledTimes(2);
  });

  it("resets to plans tab whenever reopened after closing on orders tab", async () => {
    mocks.listPlans.mockResolvedValue(makeCategorizedCatalog());
    mocks.listOrders.mockResolvedValue([makeOrder()]);

    const { rerender } = render(
      <OiOiTopUpDialog
        open={true}
        onOpenChange={vi.fn()}
        subscription={null}
        onSubscriptionUpdated={vi.fn()}
      />,
    );

    await screen.findByText("黑金月卡");

    const tablists = screen.getAllByRole("tablist");
    expect(tablists).toHaveLength(2);
    for (const tablist of tablists) {
      expect(tablist.className).toContain("bg-white");
      expect(tablist.className).not.toContain("apple-pill-track");
    }

    const monthlyTab = screen.getByRole("tab", { name: "月付" });
    expect(monthlyTab.className).toContain("bg-[#1d1d1f]");
    expect(monthlyTab.className).toContain("text-white");

    const plansTab = screen.getByRole("tab", {
      name: "oioiAccount.subTabPlans",
    });
    expect(plansTab.className).toContain("bg-[#1d1d1f]");
    expect(plansTab.className).toContain("text-white");

    fireEvent.click(
      screen.getByRole("tab", { name: "oioiAccount.subTabOrders" }),
    );
    expect(
      await screen.findByText("oioiAccount.subOrdersCountPrefix:count=1"),
    ).toBeTruthy();
    const ordersTab = screen.getByRole("tab", {
      name: "oioiAccount.subTabOrders",
    });
    expect(ordersTab.getAttribute("aria-selected")).toBe("true");
    expect(ordersTab.className).toContain("bg-[#1d1d1f]");
    expect(ordersTab.className).toContain("text-white");

    // 弹窗保持打开时父组件重渲染传入新回调，不应被踢回套餐页
    rerender(
      <OiOiTopUpDialog
        open={true}
        onOpenChange={vi.fn()}
        subscription={null}
        onSubscriptionUpdated={vi.fn()}
      />,
    );
    expect(
      screen
        .getByRole("tab", { name: "oioiAccount.subTabOrders" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(
      screen.getByText("oioiAccount.subOrdersCountPrefix:count=1"),
    ).toBeTruthy();

    // 关闭后再从首页点充值重新打开，必须强制回到套餐页
    rerender(
      <OiOiTopUpDialog
        open={false}
        onOpenChange={vi.fn()}
        subscription={null}
        onSubscriptionUpdated={vi.fn()}
      />,
    );
    rerender(
      <OiOiTopUpDialog
        open={true}
        onOpenChange={vi.fn()}
        subscription={null}
        onSubscriptionUpdated={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(
        screen
          .getByRole("tab", { name: "oioiAccount.subTabPlans" })
          .getAttribute("aria-selected"),
      ).toBe("true");
    });
    expect(
      screen
        .getByRole("tab", { name: "oioiAccount.subTabOrders" })
        .getAttribute("aria-selected"),
    ).toBe("false");
    expect(await screen.findByText("黑金月卡")).toBeTruthy();
    expect(
      screen.queryByText("oioiAccount.subOrdersCountPrefix:count=1"),
    ).toBeNull();
  });

  it("shows unread red dot on orders tab for actionable or newly updated records and clears it after viewing", async () => {
    const makeGroupBuy = (overrides: Record<string, unknown> = {}) => ({
      groupNo: "CXG-UNREAD-01",
      planId: 3,
      planName: "体验月卡",
      leaderUserId: 1,
      leaderDisplayName: "管理员",
      leaderOrderNo: "ORD-GB-01",
      originalAmountFen: 1000,
      originalAmount: "10.00",
      groupAmountFen: 900,
      groupAmount: "9.00",
      discountBps: 9000,
      expireHours: 24,
      refundFeeBps: 500,
      refundFeeAmountFen: 45,
      refundFeeAmount: "0.45",
      refundableAmountFen: 855,
      refundableAmount: "8.55",
      status: "completed",
      refundStatus: "none",
      myRole: "leader",
      inviteVersion: 1,
      createdAt: "2026-12-26T10:00:00Z",
      ...overrides,
    });

    // 1) 仅有历史已完成订单与已完成拼团时，首次打开建立静默基线，不误显红点
    mocks.listPlans.mockResolvedValue(makeCategorizedCatalog());
    mocks.listOrders.mockResolvedValue([
      makeOrder({
        orderNo: "ORD-HIST-001",
        payStatus: "paid",
        fulfillStatus: "fulfilled",
      }),
    ]);
    mocks.listGroupBuys.mockResolvedValue([makeGroupBuy()]);

    const { rerender } = render(
      <OiOiTopUpDialog
        open={true}
        onOpenChange={vi.fn()}
        subscription={null}
        onSubscriptionUpdated={vi.fn()}
      />,
    );

    await screen.findByText("黑金月卡");
    await waitFor(() => {
      expect(mocks.listGroupBuys).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByTestId("orders-tab-unread-dot")).toBeNull();

    // 2) 出现待处理拼团（如团长待支付开团）并重新打开弹窗：红点亮起
    mocks.listGroupBuys.mockResolvedValue([
      makeGroupBuy({
        groupNo: "CXG-PENDING-02",
        status: "pending_leader_pay",
      }),
    ]);
    rerender(
      <OiOiTopUpDialog
        open={false}
        onOpenChange={vi.fn()}
        subscription={null}
        onSubscriptionUpdated={vi.fn()}
      />,
    );
    rerender(
      <OiOiTopUpDialog
        open={true}
        onOpenChange={vi.fn()}
        subscription={null}
        onSubscriptionUpdated={vi.fn()}
      />,
    );

    expect(
      await screen.findByTestId("orders-tab-unread-dot"),
    ).toBeInTheDocument();

    // 3) 点击进入「订阅记录」后红点消除，本次打开内切回套餐页也不再闪回
    fireEvent.click(
      screen.getByRole("tab", { name: "oioiAccount.subTabOrders" }),
    );
    await waitFor(() => {
      expect(screen.queryByTestId("orders-tab-unread-dot")).toBeNull();
    });
    fireEvent.click(
      screen.getByRole("tab", { name: "oioiAccount.subTabPlans" }),
    );
    expect(screen.queryByTestId("orders-tab-unread-dot")).toBeNull();

    // 4) 新订单出现并重新打开弹窗：红点重新亮起，查看后再次消除并持久化
    mocks.listGroupBuys.mockResolvedValue([
      makeGroupBuy({
        groupNo: "CXG-PENDING-02",
        status: "completed",
      }),
    ]);
    mocks.listOrders.mockResolvedValue([
      makeOrder({
        orderNo: "ORD-HIST-001",
        payStatus: "paid",
        fulfillStatus: "fulfilled",
      }),
      makeOrder({
        orderNo: "ORD-NEW-002",
        payStatus: "paid",
        fulfillStatus: "fulfilled",
      }),
    ]);
    rerender(
      <OiOiTopUpDialog
        open={false}
        onOpenChange={vi.fn()}
        subscription={null}
        onSubscriptionUpdated={vi.fn()}
      />,
    );
    rerender(
      <OiOiTopUpDialog
        open={true}
        onOpenChange={vi.fn()}
        subscription={null}
        onSubscriptionUpdated={vi.fn()}
      />,
    );

    expect(
      await screen.findByTestId("orders-tab-unread-dot"),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("tab", { name: "oioiAccount.subTabOrders" }),
    );
    await waitFor(() => {
      expect(screen.queryByTestId("orders-tab-unread-dot")).toBeNull();
    });
  });

  it("lets leader reopen checkout or cancel an unpaid group buy from orders tab", async () => {
    const pendingGroup = {
      groupNo: "CXG-UNPAID-LEADER-01",
      planId: 1,
      planName: "体验周卡",
      leaderUserId: 1,
      leaderDisplayName: "管理员",
      leaderOrderNo: "ORD-LEADER-UNPAID-01",
      originalAmountFen: 1000,
      originalAmount: "10.00",
      groupAmountFen: 900,
      groupAmount: "9.00",
      discountBps: 9000,
      expireHours: 24,
      refundFeeBps: 500,
      refundFeeAmountFen: 45,
      refundFeeAmount: "0.45",
      refundableAmountFen: 855,
      refundableAmount: "8.55",
      status: "pending_leader_pay",
      refundStatus: "none",
      myRole: "leader",
      leaderPayStatus: "pending",
      leaderFulfillStatus: "pending",
      inviteVersion: 0,
      createdAt: "2026-12-26T10:00:00Z",
    };

    mocks.listPlans.mockResolvedValue(makeCategorizedCatalog());
    mocks.listOrders.mockResolvedValue([
      makeOrder({
        orderNo: "ORD-LEADER-UNPAID-01",
        planId: 1,
        planName: "体验周卡",
        amountFen: 900,
        amount: "9.00",
        payStatus: "pending",
        fulfillStatus: "pending",
      }),
    ]);
    mocks.listGroupBuys.mockResolvedValue([pendingGroup]);
    mocks.orderPaySession.mockResolvedValue({
      orderNo: "ORD-LEADER-UNPAID-01",
      checkoutMode: "qrcode",
      payChannel: "wxpay",
      qrCodeUrl: "https://pay.example.com/qr/unpaid-leader",
      payUrl: "https://pay.example.com/checkout/unpaid-leader",
      paymentUrl: "https://pay.example.com/checkout/unpaid-leader",
      payStatus: "pending",
      fulfillStatus: "pending",
    });
    mocks.cancelGroupBuy.mockResolvedValue({
      ...pendingGroup,
      status: "cancelled",
    });

    render(
      <OiOiTopUpDialog
        open={true}
        onOpenChange={vi.fn()}
        subscription={null}
        onSubscriptionUpdated={vi.fn()}
      />,
    );

    await screen.findByText("黑金月卡");
    fireEvent.click(
      screen.getByRole("tab", { name: "oioiAccount.subTabOrders" }),
    );
    const manageBtn = await screen.findByRole("button", {
      name: "oioiAccount.groupActionManagePendingPay",
    });
    fireEvent.click(manageBtn);

    // 1) 点击「支付开团」调用 orderPaySession 并切回内嵌收银台
    expect(
      await screen.findByTestId("group-pending-leader-pay-card"),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.groupPayOpenBtn" }),
    );
    await waitFor(() => {
      expect(mocks.orderPaySession).toHaveBeenCalledWith(
        "ORD-LEADER-UNPAID-01",
        {
          payChannel: "wxpay",
          checkoutMode: "qrcode",
        },
      );
    });
    expect(
      await screen.findByTestId("oioi-inapp-checkout"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("checkout-group-banner")).toBeInTheDocument();

    // 2) 返回「订阅记录」重新进入并点击「取消拼团」，列表更新为「已取消」
    fireEvent.click(
      screen.getByRole("tab", { name: "oioiAccount.subTabOrders" }),
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "oioiAccount.groupActionManagePendingPay",
      }),
    );
    mocks.listGroupBuys.mockResolvedValue([
      { ...pendingGroup, status: "cancelled" },
    ]);
    fireEvent.click(
      await screen.findByRole("button", { name: "oioiAccount.groupCancelBtn" }),
    );
    await waitFor(() => {
      expect(mocks.cancelGroupBuy).toHaveBeenCalledWith("CXG-UNPAID-LEADER-01");
    });
    expect(
      await screen.findByTestId("group-cancelled-card"),
    ).toBeInTheDocument();
    const ordersGroupSection = screen.getByTestId("orders-group-buys");
    expect(
      within(ordersGroupSection).getByText("oioiAccount.groupStatusCancelled"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("orders-tab-unread-dot")).toBeNull();
  });

  it("requires reading group buy rules and waiting for 5s countdown before creating a group buy", async () => {
    const catalog = makeCategorizedCatalog();
    catalog.items = catalog.items.map((item) =>
      item.id === 2
        ? {
            ...item,
            groupBuyEnabled: true,
            groupBuyDiscountBps: 9000,
            groupBuySize: 2,
            groupBuyAmountFen: 23220,
            groupBuyAmount: "232.20",
            groupBuyExpireHours: 24,
            groupBuyRefundFeeBps: 500,
          }
        : item,
    );
    mocks.listPlans.mockResolvedValue(catalog);
    mocks.createGroupBuy.mockResolvedValue({
      groupBuy: {
        id: 1,
        groupNo: "CXG-RULES-01",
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
        leaderUserId: 1,
        leaderDisplayName: "管理员",
        leaderOrderNo: "ORD-GROUP-RULES-01",
        status: "pending_leader_pay",
        refundStatus: "none",
        myRole: "leader",
        inviteVersion: 0,
        createdAt: "2026-12-27T07:00:00Z",
      },
      order: makeOrder({
        orderNo: "ORD-GROUP-RULES-01",
        planId: 2,
        planCode: "diamond-monthly",
        planName: "钻石月卡",
        amountFen: 23220,
        amount: "232.20",
      }),
      orderNo: "ORD-GROUP-RULES-01",
      paymentUrl: "https://pay.example.com/group-rules",
      checkoutMode: "qrcode",
      payChannel: "wxpay",
      qrCodeUrl: "weixin://wxpay/bizpayurl?pr=GROUPRULES",
      payUrl: "https://pay.example.com/group-rules",
      payStatus: "pending",
      fulfillStatus: "pending",
      amountFen: 23220,
      amount: "232.20",
      createdAt: "2026-12-27T07:00:00Z",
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
      // 1) 点击拼团按钮仅弹出规则确认框，不直接发起下单
      fireEvent.click(groupBtn);
      expect(mocks.createGroupBuy).not.toHaveBeenCalled();

      const rulesDialog = screen.getByTestId("group-buy-rules-confirm-dialog");
      expect(
        within(rulesDialog).getAllByText("oioiAccount.groupRulesConfirmRule1")
          .length,
      ).toBeGreaterThanOrEqual(1);
      expect(
        within(rulesDialog).getByText("oioiAccount.groupRulesConfirmRule2"),
      ).toBeInTheDocument();
      expect(
        within(rulesDialog).getByText(
          "oioiAccount.groupRulesConfirmRule3:feePercent=5",
        ),
      ).toBeInTheDocument();

      const confirmBtn = screen.getByTestId("group-buy-rules-confirm-btn");
      expect(confirmBtn).toBeDisabled();
      expect(confirmBtn.textContent).toBe(
        `oioiAccount.groupRulesConfirmCountdownBtn:seconds=${GROUP_BUY_RULES_CONFIRM_SECONDS}`,
      );

      // 2) 推进 4 秒仍禁用，点击暂不拼团关闭且不触发 createGroupBuy
      act(() => {
        vi.advanceTimersByTime(4000);
      });
      expect(confirmBtn).toBeDisabled();
      expect(confirmBtn.textContent).toBe(
        "oioiAccount.groupRulesConfirmCountdownBtn:seconds=1",
      );
      fireEvent.click(screen.getByTestId("group-buy-rules-cancel-btn"));
      expect(screen.queryByTestId("group-buy-rules-confirm-dialog")).toBeNull();
      expect(mocks.createGroupBuy).not.toHaveBeenCalled();

      // 3) 再次点击拼团按钮，倒计时重置为 5 秒；推进 5 秒后解锁
      fireEvent.click(groupBtn);
      const reopenedConfirmBtn = screen.getByTestId(
        "group-buy-rules-confirm-btn",
      );
      expect(reopenedConfirmBtn).toBeDisabled();
      expect(reopenedConfirmBtn.textContent).toBe(
        `oioiAccount.groupRulesConfirmCountdownBtn:seconds=${GROUP_BUY_RULES_CONFIRM_SECONDS}`,
      );

      act(() => {
        vi.advanceTimersByTime(GROUP_BUY_RULES_CONFIRM_SECONDS * 1000);
      });
      expect(reopenedConfirmBtn).not.toBeDisabled();
      expect(reopenedConfirmBtn.textContent).toBe(
        "oioiAccount.groupRulesConfirmReadyBtn",
      );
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
    expect(screen.queryByTestId("group-buy-rules-confirm-dialog")).toBeNull();
  });

  it("resolves fallback tier styles and description splitting cleanly", () => {
    const genericPlans = [
      makePlan({ id: 1, code: "a", name: "档位 A", badge: "基础" }),
      makePlan({ id: 2, code: "b", name: "档位 B", badge: "进阶" }),
      makePlan({ id: 3, code: "c", name: "档位 C", badge: "高阶" }),
    ];
    expect(resolvePlanTierStyle(genericPlans[0], 0, 3, false)).toBe("standard");
    expect(resolvePlanTierStyle(genericPlans[1], 1, 3, false)).toBe("diamond");
    expect(resolvePlanTierStyle(genericPlans[2], 2, 3, false)).toBe(
      "blackgold",
    );

    expect(splitPlanDescription("适合重度使用⚡ 每 7 天重置 200 刀。")).toEqual(
      {
        lead: "适合重度使用⚡",
        body: "每 7 天重置 200 刀。",
      },
    );
    expect(splitPlanDescription("第一行标题\n第二行详细说明")).toEqual({
      lead: "第一行标题",
      body: "第二行详细说明",
    });
  });
});
