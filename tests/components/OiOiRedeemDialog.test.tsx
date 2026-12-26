import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OiOiRedeemDialog } from "@/components/oioi/OiOiRedeemDialog";
import type {
  OiOiRedeemCodeView,
  OiOiRedemptionHistoryItem,
} from "@/lib/api/oioiAccount";

const mocks = vi.hoisted(() => ({
  redeemCode: vi.fn<(code: string) => Promise<OiOiRedeemCodeView>>(),
  listRedemptions: vi.fn<() => Promise<OiOiRedemptionHistoryItem[]>>(),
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
        if (options && "plan" in options) return `${key}:${options.plan}`;
        return key;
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
    redeemCode: mocks.redeemCode,
    listRedemptions: mocks.listRedemptions,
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

function makeRedeemView(
  overrides: Partial<OiOiRedeemCodeView> = {},
): OiOiRedeemCodeView {
  return {
    redemption: {
      id: 42,
      codeMasked: "CDX-AB**-****-1234",
      planId: 7,
      planName: "代理月卡 Pro",
      planType: "subscription",
      quotaUsd: 120,
      unlimitedQuota: false,
      durationUnit: "month",
      durationValue: 1,
      subscriptionEndAt: 1893456000,
      redeemedAt: "2026-12-15T12:00:00Z",
      status: "redeemed",
    },
    subscription: {
      hasActive: true,
      activeCount: 1,
      billingPreference: "subscription",
      unlimitedQuota: false,
      totalUsd: 120,
      usedUsd: 0,
      remainingUsd: 120,
      totalQuotaUnits: 60000000,
      usedQuotaUnits: 0,
      remainQuotaUnits: 60000000,
      quotaPerUnit: 500000,
      primaryPlanTitle: "代理月卡 Pro",
      primaryEndTime: 1893456000,
      activeSubscriptions: [],
    },
    balance: {
      remainingUsd: 0,
      usedUsd: 0,
      totalUsd: 0,
      quotaUnits: 0,
      usedQuotaUnits: 0,
      quotaPerUnit: 500000,
    },
    stateSyncPartial: false,
    ...overrides,
  };
}

describe("OiOiRedeemDialog", () => {
  beforeEach(() => {
    mocks.redeemCode.mockReset();
    mocks.listRedemptions.mockReset();
    mocks.toastSuccess.mockReset();
    mocks.toastError.mockReset();
    mocks.launchCelebrationFireworks.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("redeems activation code, renders plan summary, and notifies parent", async () => {
    const view = makeRedeemView();
    mocks.redeemCode.mockResolvedValue(view);
    const onSubscriptionUpdated = vi.fn();

    render(
      <OiOiRedeemDialog
        open={true}
        onOpenChange={vi.fn()}
        onSubscriptionUpdated={onSubscriptionUpdated}
      />,
    );

    const input = screen.getByPlaceholderText(
      "oioiAccount.redeemInputPlaceholder",
    );
    const submitBtn = screen.getByRole("button", {
      name: "oioiAccount.redeemSubmitButton",
    });
    expect(submitBtn).toBeDisabled();

    fireEvent.change(input, { target: { value: "  CDX-ABCD-EFGH-1234  " } });
    expect(submitBtn).toBeEnabled();

    await act(async () => {
      fireEvent.click(submitBtn);
      await Promise.resolve();
    });

    expect(mocks.redeemCode).toHaveBeenCalledWith("CDX-ABCD-EFGH-1234");
    expect(
      await screen.findByText("oioiAccount.redeemSuccessTitle"),
    ).toBeInTheDocument();
    expect(screen.getByText("代理月卡 Pro")).toBeInTheDocument();
    expect(screen.getByText("CDX-AB**-****-1234")).toBeInTheDocument();
    expect(onSubscriptionUpdated).toHaveBeenCalledWith(
      view.subscription,
      view.balance,
    );
    expect(mocks.launchCelebrationFireworks).toHaveBeenCalledTimes(1);
    expect(mocks.launchCelebrationFireworks).toHaveBeenCalledWith("new_plan");
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "oioiAccount.redeemSuccessToast:代理月卡 Pro",
    );
    expect(input).toHaveValue("");
  });

  it("shows partial sync notice when stateSyncPartial is true", async () => {
    mocks.redeemCode.mockResolvedValue(
      makeRedeemView({ stateSyncPartial: true }),
    );

    render(<OiOiRedeemDialog open={true} onOpenChange={vi.fn()} />);

    fireEvent.change(
      screen.getByPlaceholderText("oioiAccount.redeemInputPlaceholder"),
      { target: { value: "CDX-1111" } },
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "oioiAccount.redeemSubmitButton" }),
      );
      await Promise.resolve();
    });

    expect(
      await screen.findByText("oioiAccount.redeemPartialSyncNotice"),
    ).toBeInTheDocument();
  });

  it("renders inline error banner when redeemCode fails", async () => {
    mocks.redeemCode.mockRejectedValue(new Error("激活码已被使用"));

    render(<OiOiRedeemDialog open={true} onOpenChange={vi.fn()} />);

    fireEvent.change(
      screen.getByPlaceholderText("oioiAccount.redeemInputPlaceholder"),
      { target: { value: "CDX-USED" } },
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "oioiAccount.redeemSubmitButton" }),
      );
      await Promise.resolve();
    });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("激活码已被使用");
    expect(mocks.toastError).toHaveBeenCalledWith("激活码已被使用");
    expect(mocks.launchCelebrationFireworks).not.toHaveBeenCalled();
  });

  it("loads redemption history including fulfill_failed reason when switching tab", async () => {
    mocks.listRedemptions.mockResolvedValue([
      {
        id: 1,
        codeMasked: "CDX-11**-****-AAAA",
        planId: 2,
        planName: "月卡标准版",
        planType: "subscription",
        quotaUsd: 50,
        unlimitedQuota: false,
        durationUnit: "month",
        durationValue: 1,
        subscriptionEndAt: 1893456000,
        redeemedAt: "2026-12-10T10:00:00Z",
        status: "redeemed",
      },
      {
        id: 2,
        codeMasked: "CDX-22**-****-BBBB",
        planId: 3,
        planName: "周卡畅享版",
        planType: "subscription",
        quotaUsd: 0,
        unlimitedQuota: true,
        durationUnit: "day",
        durationValue: 7,
        subscriptionEndAt: 0,
        redeemedAt: "2026-12-12T10:00:00Z",
        status: "fulfill_failed",
        fulfillError: "上游绑定超时，请联系客服补发",
      },
    ]);

    render(<OiOiRedeemDialog open={true} onOpenChange={vi.fn()} />);

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.redeemTabHistory" }),
    );

    await waitFor(() => expect(mocks.listRedemptions).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("月卡标准版")).toBeInTheDocument();
    expect(screen.getByText("周卡畅享版")).toBeInTheDocument();
    expect(
      screen.getByText("oioiAccount.redeemStatusRedeemed"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("oioiAccount.redeemStatusFailed"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("上游绑定超时，请联系客服补发"),
    ).toBeInTheDocument();
  });
});
