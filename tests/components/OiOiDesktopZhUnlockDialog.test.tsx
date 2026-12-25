import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OiOiDesktopZhUnlockDialog } from "@/components/oioi/OiOiDesktopZhUnlockDialog";
import type {
  OiOiCodexOrderView,
  OiOiCreateOrderView,
  OiOiDesktopZhEntitlement,
} from "@/lib/api/oioiAccount";

const mocks = vi.hoisted(() => ({
  createDesktopZhOrder: vi.fn(),
  getOrder: vi.fn<(orderNo: string) => Promise<OiOiCodexOrderView>>(),
  openPaymentUrl: vi.fn<(url: string) => Promise<boolean>>(),
  openPaymentWindow: vi.fn<(url: string) => Promise<boolean>>(),
  closePaymentWindow: vi.fn<() => Promise<boolean>>(),
  orderPaySession: vi.fn(),
  toastSuccess: vi.fn<(msg: string) => void>(),
  toastError: vi.fn<(msg: string) => void>(),
  toastInfo: vi.fn<(msg: string) => void>(),
}));

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) => {
        if (options && "price" in options) return `${key}:${options.price}`;
        if (options && "orderNo" in options) return `${key}:${options.orderNo}`;
        return key;
      },
    }),
  };
});

vi.mock("@/lib/api/oioiAccount", () => ({
  oioiAccountApi: {
    createDesktopZhOrder: mocks.createDesktopZhOrder,
    getOrder: mocks.getOrder,
    openPaymentUrl: mocks.openPaymentUrl,
    openPaymentWindow: mocks.openPaymentWindow,
    closePaymentWindow: mocks.closePaymentWindow,
    orderPaySession: mocks.orderPaySession,
  },
}));

vi.mock("@/lib/toast", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    info: mocks.toastInfo,
  },
}));

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? <div data-testid="dialog-root">{children}</div> : null,
  DialogContent: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DialogHeader: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DialogTitle: ({ children }: { children: React.ReactNode }) => (
    <h2>{children}</h2>
  ),
  DialogDescription: ({ children }: { children: React.ReactNode }) => (
    <p>{children}</p>
  ),
  DialogFooter: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

const LOCKED_ENTITLEMENT: OiOiDesktopZhEntitlement = {
  featureCode: "desktop_zh_launch",
  paywallEnabled: true,
  unlocked: false,
  priceFen: 500,
  price: "5.00",
  paymentAvailable: true,
  paymentUnavailableReason: "",
};

function makePendingOrder(): OiOiCreateOrderView {
  return {
    orderNo: "CXZH202612110001",
    paymentUrl: "https://pay.example.test/submit?order=CXZH202612110001",
    checkoutMode: "qrcode",
    payChannel: "wxpay",
    qrCodeUrl: "weixin://wxpay/bizpayurl?pr=ZH001",
    payUrl: "https://pay.example.test/submit?order=CXZH202612110001",
    payStatus: "pending",
    fulfillStatus: "pending",
    planId: 0,
    planCode: "feature:desktop_zh_launch",
    planName: "免代理一键汉化（永久解锁）",
    planType: "feature_unlock",
    quotaCents: 0,
    quotaUsd: 0,
    amountFen: 500,
    amount: "5.00",
    createdAt: "2026-12-11T04:00:00Z",
  };
}

function makeFulfilledOrder(
  entitlement: OiOiDesktopZhEntitlement,
): OiOiCodexOrderView {
  return {
    orderNo: "CXZH202612110001",
    planId: 0,
    planCode: "feature:desktop_zh_launch",
    planName: "免代理一键汉化（永久解锁）",
    planType: "feature_unlock",
    quotaCents: 0,
    quotaUsd: 0,
    quotaUnits: 0,
    amountFen: 500,
    amount: "5.00",
    provider: "dulupay",
    payStatus: "paid",
    fulfillStatus: "fulfilled",
    createdAt: "2026-12-11T04:00:00Z",
    desktopZhEntitlement: entitlement,
  };
}

describe("OiOiDesktopZhUnlockDialog", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.openPaymentUrl.mockResolvedValue(true);
    mocks.openPaymentWindow.mockResolvedValue(true);
    mocks.closePaymentWindow.mockResolvedValue(true);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("creates order, polls until fulfilled, triggers onUnlocked and closes", async () => {
    const unlockedEntitlement: OiOiDesktopZhEntitlement = {
      ...LOCKED_ENTITLEMENT,
      unlocked: true,
      source: "purchase",
    };
    mocks.createDesktopZhOrder.mockResolvedValue(makePendingOrder());
    mocks.getOrder.mockResolvedValue(makeFulfilledOrder(unlockedEntitlement));

    const onUnlocked = vi.fn().mockResolvedValue(undefined);
    const onOpenChange = vi.fn();

    render(
      <OiOiDesktopZhUnlockDialog
        open={true}
        onOpenChange={onOpenChange}
        entitlement={LOCKED_ENTITLEMENT}
        onUnlocked={onUnlocked}
      />,
    );

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", {
          name: /oioiAccount\.zhUnlockPayButton:5/,
        }),
      );
      await Promise.resolve();
    });

    expect(mocks.createDesktopZhOrder).toHaveBeenCalledWith({
      payChannel: "wxpay",
      checkoutMode: "qrcode",
    });
    expect(mocks.toastInfo).toHaveBeenCalledWith(
      "oioiAccount.zhUnlockOrderCreated",
    );
    expect(
      screen.getByText("oioiAccount.subOrderNo:CXZH202612110001"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("oioi-qr-svg")).toBeInTheDocument();

    // Browser fallback link invokes openPaymentUrl with the checkout link.
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", {
          name: /oioiAccount\.checkoutBrowserFallbackLink/,
        }),
      );
      await Promise.resolve();
    });
    expect(mocks.openPaymentUrl).toHaveBeenCalledWith(
      "https://pay.example.test/submit?order=CXZH202612110001",
    );

    // Advance 2s polling tick -> order resolves as fulfilled -> calls onUnlocked and closes.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
      await Promise.resolve();
    });

    expect(mocks.getOrder).toHaveBeenCalledWith("CXZH202612110001");
    expect(onUnlocked).toHaveBeenCalledWith(unlockedEntitlement);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("disables pay button and shows notice when payment channel is unavailable", () => {
    render(
      <OiOiDesktopZhUnlockDialog
        open={true}
        onOpenChange={vi.fn()}
        entitlement={{
          ...LOCKED_ENTITLEMENT,
          paymentAvailable: false,
          paymentUnavailableReason: "收银台暂未启用",
        }}
        onUnlocked={vi.fn()}
      />,
    );

    expect(screen.getByText("收银台暂未启用")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /oioiAccount\.zhUnlockPayButton:5/ }),
    ).toBeDisabled();
  });

  it("displays inline error and toast when order creation fails", async () => {
    mocks.createDesktopZhOrder.mockRejectedValue(new Error("当前账号已解锁"));

    render(
      <OiOiDesktopZhUnlockDialog
        open={true}
        onOpenChange={vi.fn()}
        entitlement={LOCKED_ENTITLEMENT}
        onUnlocked={vi.fn()}
      />,
    );

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", {
          name: /oioiAccount\.zhUnlockPayButton:5/,
        }),
      );
      await Promise.resolve();
    });

    expect(screen.getByText("当前账号已解锁")).toBeInTheDocument();
    expect(mocks.toastError).toHaveBeenCalledWith("当前账号已解锁");
  });
});
