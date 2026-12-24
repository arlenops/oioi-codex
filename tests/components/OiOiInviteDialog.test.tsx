import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  OiOiInviteDialog,
  formatInviteFenYuan,
  formatInviteRatePercent,
} from "@/components/oioi/OiOiInviteDialog";
import type { OiOiPortalInvitesView } from "@/lib/api/oioiAccount";

const mocks = vi.hoisted(() => ({
  getPortalInvites: vi.fn<() => Promise<OiOiPortalInvitesView>>(),
  copyText: vi.fn<(text: string) => Promise<void>>(),
  toastSuccess: vi.fn<(msg: string) => void>(),
  toastError: vi.fn<(msg: string) => void>(),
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
    getPortalInvites: mocks.getPortalInvites,
  },
}));

vi.mock("@/lib/clipboard", () => ({
  copyText: mocks.copyText,
}));

vi.mock("@/lib/toast", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
  },
}));

function makeInvites(
  overrides: Partial<OiOiPortalInvitesView> = {},
): OiOiPortalInvitesView {
  return {
    origin: "https://oioiart.com",
    inviteCode: "CDX-888",
    inviteUrl: "https://oioibot.com/?ref=CDX-888",
    commissionRateBps: 500,
    commissionRechargeLimit: 3,
    inviteeCount: 4,
    rebateBalanceFen: 3250,
    totalEarnedFen: 6480,
    cashPayoutRatioBps: 5000,
    cashPayoutPreviewFen: 1625,
    records: [
      {
        kind: "codex_subscription",
        username: "alice",
        planName: "黑金月卡",
        rechargeFen: 39800,
        rebateFen: 1990,
        rateBps: 500,
        createdAt: "2026-12-20T10:00:00Z",
      },
      {
        kind: "recharge",
        username: "bob",
        rechargeFen: 10000,
        rebateFen: 500,
        rateBps: 500,
        createdAt: "2026-12-19T08:00:00Z",
      },
      {
        kind: "register",
        username: "carol",
        rechargeFen: 0,
        rebateFen: 0,
        rateBps: 0,
        createdAt: "2026-12-18T06:00:00Z",
      },
    ],
    ...overrides,
  };
}

describe("OiOiInviteDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.copyText.mockResolvedValue(undefined);
    mocks.getPortalInvites.mockResolvedValue(makeInvites());
  });

  afterEach(() => {
    cleanup();
  });

  it("formats rebate rates and fen amounts cleanly", () => {
    expect(formatInviteRatePercent(500)).toBe("5%");
    expect(formatInviteRatePercent(750)).toBe("7.5%");
    expect(formatInviteRatePercent(0)).toBe("5%");
    expect(formatInviteFenYuan(6480)).toBe("64.80");
    expect(formatInviteFenYuan(0)).toBe("0.00");
    expect(formatInviteFenYuan(-10)).toBe("0.00");
  });

  it("renders stats, invite link, code, and all invite record kinds", async () => {
    render(<OiOiInviteDialog open={true} onOpenChange={vi.fn()} />);

    expect(
      await screen.findByDisplayValue("https://oioibot.com/?ref=CDX-888"),
    ).toBeTruthy();
    expect(mocks.getPortalInvites).toHaveBeenCalledTimes(1);
    expect(screen.getByText("CDX-888")).toBeTruthy();
    expect(
      screen.getByText("oioiAccount.inviteModalStatInviteesUnit:count=4"),
    ).toBeTruthy();
    expect(screen.getByText("¥64.80")).toBeTruthy();
    expect(screen.getByText("¥32.50")).toBeTruthy();
    expect(screen.getByText("alice")).toBeTruthy();
    expect(screen.getByText(/黑金月卡/)).toBeTruthy();
    expect(screen.getByText("+¥19.90")).toBeTruthy();
    expect(
      screen.getByText("oioiAccount.inviteModalRecordKindCodex"),
    ).toBeTruthy();
    expect(screen.getByText("bob")).toBeTruthy();
    expect(screen.getByText("+¥5.00")).toBeTruthy();
    expect(
      screen.getByText("oioiAccount.inviteModalRecordKindRecharge"),
    ).toBeTruthy();
    expect(screen.getByText("carol")).toBeTruthy();
    expect(
      screen.getByText("oioiAccount.inviteModalRecordKindRegister"),
    ).toBeTruthy();
    expect(
      screen.getByText("oioiAccount.inviteModalRecordRegistered"),
    ).toBeTruthy();
  });

  it("copies invite link, invite code, and share message", async () => {
    render(<OiOiInviteDialog open={true} onOpenChange={vi.fn()} />);
    await screen.findByDisplayValue("https://oioibot.com/?ref=CDX-888");

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.inviteModalCopyLink" }),
    );
    await waitFor(() => {
      expect(mocks.copyText).toHaveBeenCalledWith(
        "https://oioibot.com/?ref=CDX-888",
      );
    });
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "oioiAccount.inviteModalLinkCopiedToast",
    );

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.inviteModalCopyCode" }),
    );
    await waitFor(() => {
      expect(mocks.copyText).toHaveBeenCalledWith("CDX-888");
    });
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "oioiAccount.inviteModalCodeCopiedToast:code=CDX-888",
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "oioiAccount.inviteModalCopyShareBtn",
      }),
    );
    await waitFor(() => {
      expect(mocks.copyText).toHaveBeenCalledWith(
        "oioiAccount.inviteModalShareText:url=https://oioibot.com/?ref=CDX-888,code=CDX-888",
      );
    });
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "oioiAccount.inviteModalShareCopiedToast",
    );
  });

  it("renders empty records state when user has no invites yet", async () => {
    mocks.getPortalInvites.mockResolvedValue(
      makeInvites({
        inviteeCount: 0,
        rebateBalanceFen: 0,
        totalEarnedFen: 0,
        records: [],
      }),
    );
    render(<OiOiInviteDialog open={true} onOpenChange={vi.fn()} />);

    expect(
      await screen.findByText("oioiAccount.inviteModalRecordsEmpty"),
    ).toBeTruthy();
  });

  it("shows error state and retries loading, plus supports manual refresh", async () => {
    mocks.getPortalInvites
      .mockRejectedValueOnce(new Error("服务端尚未开放客户端邀请信息接口"))
      .mockResolvedValueOnce(makeInvites())
      .mockResolvedValueOnce(makeInvites({ inviteeCount: 5 }));

    render(<OiOiInviteDialog open={true} onOpenChange={vi.fn()} />);

    expect(
      await screen.findByText("服务端尚未开放客户端邀请信息接口"),
    ).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "oioiAccount.inviteModalRetry" }),
    );
    expect(
      await screen.findByText(
        "oioiAccount.inviteModalStatInviteesUnit:count=4",
      ),
    ).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", {
        name: "oioiAccount.inviteModalRefreshAria",
      }),
    );
    expect(
      await screen.findByText(
        "oioiAccount.inviteModalStatInviteesUnit:count=5",
      ),
    ).toBeTruthy();
    expect(mocks.getPortalInvites).toHaveBeenCalledTimes(3);
  });

  it("does not fetch when closed", () => {
    render(<OiOiInviteDialog open={false} onOpenChange={vi.fn()} />);
    expect(mocks.getPortalInvites).not.toHaveBeenCalled();
  });

  it("renders apply rebate button only when callback is provided and triggers it", async () => {
    const onApplyRebate = vi.fn();
    const { rerender } = render(
      <OiOiInviteDialog open={true} onOpenChange={vi.fn()} />,
    );
    await screen.findByDisplayValue("https://oioibot.com/?ref=CDX-888");
    expect(
      screen.queryByRole("button", {
        name: "oioiAccount.inviteModalApplyRebate",
      }),
    ).toBeNull();

    rerender(
      <OiOiInviteDialog
        open={true}
        onOpenChange={vi.fn()}
        onApplyRebate={onApplyRebate}
      />,
    );
    const applyBtn = screen.getByRole("button", {
      name: "oioiAccount.inviteModalApplyRebate",
    });
    fireEvent.click(applyBtn);
    expect(onApplyRebate).toHaveBeenCalledTimes(1);
  });
});
