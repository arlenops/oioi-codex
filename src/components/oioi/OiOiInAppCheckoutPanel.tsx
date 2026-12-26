import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  MonitorSmartphone,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { OiOiGroupBuyAvatarPair } from "@/components/oioi/OiOiGroupBuyAvatarPair";
import { OiOiQrCode } from "@/components/oioi/OiOiQrCode";
import { toast } from "@/lib/toast";
import { sanitizeUpstreamBrandingText } from "@/utils/errorUtils";
import {
  oioiAccountApi,
  type OiOiCheckoutMode,
  type OiOiPayChannel,
} from "@/lib/api/oioiAccount";
import { cn } from "@/lib/utils";

export interface CheckoutSessionInfo {
  orderNo: string;
  planName: string;
  specText?: string;
  amount: string;
  payStatus: string;
  fulfillStatus: string;
  fulfillError?: string;
  paymentUrl?: string;
  checkoutMode?: OiOiCheckoutMode;
  payChannel?: OiOiPayChannel | string;
  qrCodeUrl?: string;
  payUrl?: string;
}

export interface CheckoutGroupBuyContext {
  groupNo: string;
  role: "leader" | "invitee";
  discountBps?: number;
  expireHours?: number;
  refundFeeBps?: number;
  leaderDisplayName?: string;
  expiresAt?: string | null;
}

export interface OiOiInAppCheckoutPanelProps {
  session: CheckoutSessionInfo;
  availablePayChannels?: readonly OiOiPayChannel[];
  polling?: boolean;
  pollExpired?: boolean;
  checking?: boolean;
  groupBuy?: CheckoutGroupBuyContext | null;
  settledTitle?: string;
  settledDescription?: string;
  onSessionChange?: (patch: Partial<CheckoutSessionInfo>) => void;
  onCheckNow: () => void | Promise<void>;
  onBack?: () => void;
  backLabel?: string;
  compact?: boolean;
}

function errMsg(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) {
    return sanitizeUpstreamBrandingText(err.message);
  }
  if (typeof err === "string" && err.trim()) {
    return sanitizeUpstreamBrandingText(err);
  }
  return sanitizeUpstreamBrandingText(fallback);
}

function formatFeePercent(bps?: number): string {
  const effective = typeof bps === "number" && bps > 0 ? bps : 500;
  return (effective / 100).toFixed(effective % 100 === 0 ? 0 : 1);
}

export function OiOiInAppCheckoutPanel({
  session,
  availablePayChannels,
  polling = false,
  pollExpired = false,
  checking = false,
  groupBuy = null,
  settledTitle,
  settledDescription,
  onSessionChange,
  onCheckNow,
  onBack,
  backLabel,
  compact = false,
}: OiOiInAppCheckoutPanelProps) {
  const { t } = useTranslation();

  const channels = useMemo<OiOiPayChannel[]>(() => {
    const filtered = (availablePayChannels ?? ["wxpay", "alipay"]).filter(
      (ch): ch is OiOiPayChannel => ch === "wxpay" || ch === "alipay",
    );
    return filtered.length > 0 ? filtered : ["wxpay", "alipay"];
  }, [availablePayChannels]);

  const initialChannel: OiOiPayChannel =
    session.payChannel === "alipay" && channels.includes("alipay")
      ? "alipay"
      : channels[0];

  const [selectedChannel, setSelectedChannel] =
    useState<OiOiPayChannel>(initialChannel);
  const [switchingChannel, setSwitchingChannel] = useState(false);
  const [channelError, setChannelError] = useState<string | null>(null);
  const [openingWindow, setOpeningWindow] = useState(false);
  const [localSession, setLocalSession] = useState<{
    orderNo: string;
    checkoutMode?: OiOiCheckoutMode;
    payChannel?: OiOiPayChannel | string;
    qrCodeUrl?: string;
    payUrl?: string;
    paymentUrl?: string;
  }>({
    orderNo: session.orderNo,
    checkoutMode: session.checkoutMode,
    payChannel: session.payChannel || initialChannel,
    qrCodeUrl: session.qrCodeUrl,
    payUrl: session.payUrl,
    paymentUrl: session.paymentUrl,
  });

  const openedWindowRef = useRef(false);
  const autoOpenedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    setLocalSession({
      orderNo: session.orderNo,
      checkoutMode: session.checkoutMode,
      payChannel: session.payChannel || initialChannel,
      qrCodeUrl: session.qrCodeUrl,
      payUrl: session.payUrl,
      paymentUrl: session.paymentUrl,
    });
    if (session.payChannel === "wxpay" || session.payChannel === "alipay") {
      setSelectedChannel(session.payChannel);
    }
  }, [
    session.orderNo,
    session.checkoutMode,
    session.payChannel,
    session.qrCodeUrl,
    session.payUrl,
    session.paymentUrl,
    initialChannel,
  ]);

  const isFulfilled = session.fulfillStatus === "fulfilled";
  const isWaitingGroup = session.fulfillStatus === "waiting_group";
  const isPaid = session.payStatus === "paid";
  const isSettled = isFulfilled || isWaitingGroup;

  const activeQrCode = (localSession.qrCodeUrl ?? "").trim();
  const activePayUrl = (
    localSession.payUrl ||
    localSession.paymentUrl ||
    ""
  ).trim();
  const effectiveMode =
    localSession.checkoutMode === "qrcode" && activeQrCode
      ? "qrcode"
      : activePayUrl
        ? "webview"
        : "pending";

  const closeWindowIfOpened = useCallback(() => {
    if (!openedWindowRef.current) return;
    openedWindowRef.current = false;
    void oioiAccountApi.closePaymentWindow().catch(() => {
      // ignore close errors
    });
  }, []);

  useEffect(() => {
    if (isSettled) {
      closeWindowIfOpened();
    }
  }, [isSettled, closeWindowIfOpened]);

  useEffect(() => {
    return () => {
      closeWindowIfOpened();
    };
  }, [closeWindowIfOpened]);

  const handleOpenInAppWindow = useCallback(
    async (targetUrl: string) => {
      if (!targetUrl || openingWindow) return;
      setOpeningWindow(true);
      try {
        await oioiAccountApi.openPaymentWindow(targetUrl);
        openedWindowRef.current = true;
      } catch (err) {
        toast.error(errMsg(err, t("oioiAccount.checkoutOpenWindowFailed")));
      } finally {
        setOpeningWindow(false);
      }
    },
    [openingWindow, t],
  );

  // When server returns webview mode (no QR code), open the embedded payment window automatically once per URL.
  useEffect(() => {
    if (isSettled || switchingChannel) return;
    if (effectiveMode !== "webview" || !activePayUrl) return;
    const key = `${session.orderNo}:${selectedChannel}:${activePayUrl}`;
    if (autoOpenedKeyRef.current === key) return;
    autoOpenedKeyRef.current = key;
    void handleOpenInAppWindow(activePayUrl);
  }, [
    isSettled,
    switchingChannel,
    effectiveMode,
    activePayUrl,
    session.orderNo,
    selectedChannel,
    handleOpenInAppWindow,
  ]);

  const handleSwitchChannel = async (channel: OiOiPayChannel) => {
    if (switchingChannel || isSettled) return;
    if (
      channel === selectedChannel &&
      (activeQrCode || activePayUrl) &&
      !channelError
    ) {
      return;
    }
    setSelectedChannel(channel);
    setSwitchingChannel(true);
    setChannelError(null);
    try {
      const next = await oioiAccountApi.orderPaySession(session.orderNo, {
        payChannel: channel,
        checkoutMode: "qrcode",
      });
      const patch: Partial<CheckoutSessionInfo> = {
        paymentUrl: next.paymentUrl || localSession.paymentUrl,
        checkoutMode: next.checkoutMode,
        payChannel: next.payChannel || channel,
        qrCodeUrl: next.qrCodeUrl || "",
        payUrl: next.payUrl || "",
        payStatus: next.payStatus || session.payStatus,
        fulfillStatus: next.fulfillStatus || session.fulfillStatus,
      };
      setLocalSession({
        orderNo: session.orderNo,
        checkoutMode: patch.checkoutMode,
        payChannel: patch.payChannel,
        qrCodeUrl: patch.qrCodeUrl,
        payUrl: patch.payUrl,
        paymentUrl: patch.paymentUrl,
      });
      onSessionChange?.(patch);
    } catch (err) {
      const msg = errMsg(err, t("oioiAccount.checkoutSwitchChannelFailed"));
      setChannelError(msg);
      toast.error(msg);
    } finally {
      setSwitchingChannel(false);
    }
  };

  const handleOpenExternalFallback = async () => {
    if (!activePayUrl) return;
    try {
      await oioiAccountApi.openPaymentUrl(activePayUrl);
    } catch (err) {
      toast.error(errMsg(err, t("oioiAccount.subOpenPaymentFailed")));
    }
  };

  const expireHours = groupBuy?.expireHours ?? 24;
  const feePercent = formatFeePercent(groupBuy?.refundFeeBps);

  return (
    <div
      data-testid="oioi-inapp-checkout"
      className={cn("mx-auto space-y-4", compact ? "w-full" : "max-w-[780px]")}
    >
      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[#6e6e73] transition-colors hover:text-[#1d1d1f] dark:text-[#a1a1a6] dark:hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{backLabel || t("oioiAccount.subBackToPlans")}</span>
        </button>
      ) : null}

      <div
        className={cn(
          "apple-inner-card grid overflow-hidden rounded-[24px] border border-black/[0.06] dark:border-white/[0.08]",
          compact ? "grid-cols-1" : "grid-cols-1 md:grid-cols-[1.05fr_0.95fr]",
        )}
      >
        {/* Left: Order & Group Summary */}
        <div className="flex flex-col justify-between gap-4 border-b border-black/[0.06] bg-white/55 p-5 dark:border-white/[0.08] dark:bg-white/[0.03] md:border-b-0 md:border-e sm:p-6">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                {isFulfilled ? (
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500" />
                ) : isWaitingGroup ? (
                  <Users className="mt-0.5 h-5 w-5 shrink-0 text-rose-500" />
                ) : isPaid && session.fulfillStatus === "failed" ? (
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
                ) : (
                  <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
                )}
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[#1d1d1f] dark:text-white">
                    {isFulfilled
                      ? settledTitle || t("oioiAccount.subActiveOrderTitleDone")
                      : isWaitingGroup
                        ? t("oioiAccount.groupCheckoutPaidWaitingTitle")
                        : isPaid && session.fulfillStatus === "failed"
                          ? t("oioiAccount.subActiveOrderTitleFailed")
                          : isPaid
                            ? t("oioiAccount.subActiveOrderTitlePaid")
                            : t("oioiAccount.subActiveOrderTitlePending")}
                  </div>
                  <div className="mt-0.5 break-all font-mono text-[11px] text-[#86868b]">
                    {t("oioiAccount.subOrderNo", { orderNo: session.orderNo })}
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-black/[0.05] bg-black/[0.025] p-4 dark:border-white/[0.06] dark:bg-white/[0.04]">
              <div className="flex items-baseline justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-[#1d1d1f] dark:text-white">
                    {session.planName}
                  </div>
                  {session.specText ? (
                    <div className="mt-0.5 font-mono text-[11px] text-[#6e6e73] dark:text-[#a1a1a6]">
                      {session.specText}
                    </div>
                  ) : null}
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-[10px] text-[#86868b]">
                    {t("oioiAccount.checkoutPayableLabel")}
                  </div>
                  <div className="font-mono text-2xl font-bold tracking-tight text-[#1d1d1f] dark:text-white">
                    ¥{session.amount}
                  </div>
                </div>
              </div>
            </div>

            {groupBuy ? (
              <div
                data-testid="checkout-group-banner"
                className="space-y-2.5 rounded-2xl border border-rose-500/20 bg-rose-500/[0.06] p-3.5 text-xs dark:border-rose-400/20 dark:bg-rose-500/10"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-rose-700 dark:text-rose-300">
                    <Users className="h-3.5 w-3.5" />
                    {t("oioiAccount.groupBannerTitle")}
                  </span>
                  <span className="font-mono text-[11px] text-rose-600/80 dark:text-rose-300/80">
                    {groupBuy.groupNo}
                  </span>
                </div>

                <div className="rounded-xl bg-white/80 px-2.5 py-3 dark:bg-black/25">
                  <OiOiGroupBuyAvatarPair
                    size="sm"
                    leaderName={
                      groupBuy.role === "leader"
                        ? t("oioiAccount.groupSeatLeader")
                        : groupBuy.leaderDisplayName ||
                          t("oioiAccount.groupSeatLeader")
                    }
                    leaderBadge={t("oioiAccount.groupSeatLeader")}
                    leaderStatus={
                      groupBuy.role === "leader"
                        ? isPaid || isWaitingGroup
                          ? t("oioiAccount.groupSeatPaid")
                          : t("oioiAccount.groupSeatYouPaying")
                        : t("oioiAccount.groupSeatPaid")
                    }
                    leaderPaid={
                      groupBuy.role === "invitee" || isPaid || isWaitingGroup
                    }
                    inviteeState={
                      session.fulfillStatus === "group_expired"
                        ? "expired"
                        : groupBuy.role === "invitee" && (isPaid || isFulfilled)
                          ? "paid"
                          : "empty"
                    }
                    inviteeName={t("oioiAccount.groupSeatInvitee")}
                    inviteeBadge={
                      session.fulfillStatus === "group_expired"
                        ? t("oioiAccount.groupStageExpiredBadge")
                        : groupBuy.role === "invitee" && (isPaid || isFulfilled)
                          ? t("oioiAccount.groupAvatarBadgeMember")
                          : groupBuy.role === "invitee"
                            ? t("oioiAccount.groupAvatarBadgePendingPay")
                            : t("oioiAccount.groupAvatarBadgeInvite")
                    }
                    inviteeStatus={
                      session.fulfillStatus === "group_expired"
                        ? t("oioiAccount.groupSeatExpired")
                        : groupBuy.role === "invitee"
                          ? isPaid || isFulfilled
                            ? t("oioiAccount.groupSeatPaid")
                            : t("oioiAccount.groupSeatYouPaying")
                          : t("oioiAccount.groupSeatWaitingInvite")
                    }
                    bridgeLabel={
                      session.fulfillStatus === "group_expired"
                        ? t("oioiAccount.groupStageExpiredBadge")
                        : isFulfilled
                          ? t("oioiAccount.groupStageCompletedBadge")
                          : t("oioiAccount.groupStageNeedOneBadge")
                    }
                    bridgeTone={
                      session.fulfillStatus === "group_expired"
                        ? "muted"
                        : isFulfilled
                          ? "emerald"
                          : "rose"
                    }
                  />
                </div>

                <p className="text-[11px] leading-relaxed text-rose-800/85 dark:text-rose-200/85">
                  {t("oioiAccount.groupRefundRuleHint", {
                    hours: expireHours,
                    feePercent,
                  })}
                </p>
              </div>
            ) : null}

            {session.fulfillError ? (
              <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {sanitizeUpstreamBrandingText(session.fulfillError)}
              </div>
            ) : null}
          </div>

          <div className="flex items-center gap-2 text-[11px] text-[#86868b]">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
            <span>{t("oioiAccount.checkoutSecureTip")}</span>
          </div>
        </div>

        {/* Right: Channel Switcher & QR / In-App Window */}
        <div className="flex flex-col items-center justify-center gap-4 p-5 sm:p-6">
          {isSettled ? (
            <div className="space-y-2 py-6 text-center">
              <div
                className={cn(
                  "mx-auto flex h-12 w-12 items-center justify-center rounded-full",
                  isFulfilled
                    ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
                    : "bg-rose-500/15 text-rose-600 dark:text-rose-300",
                )}
              >
                {isFulfilled ? (
                  <CheckCircle2 className="h-6 w-6" />
                ) : (
                  <Users className="h-6 w-6" />
                )}
              </div>
              <div className="text-sm font-bold text-[#1d1d1f] dark:text-white">
                {isFulfilled
                  ? t("oioiAccount.checkoutSettledHeading")
                  : t("oioiAccount.groupCheckoutPaidBadge")}
              </div>
              <div className="text-xs text-[#6e6e73] dark:text-[#a1a1a6]">
                {settledDescription ||
                  (isFulfilled
                    ? t("oioiAccount.checkoutSettledHint")
                    : t("oioiAccount.groupCheckoutPaidWaitingDesc"))}
              </div>
            </div>
          ) : (
            <>
              {/* Payment Channel Pills */}
              <div
                role="tablist"
                aria-label={t("oioiAccount.checkoutChannelAriaLabel")}
                className="apple-pill-track inline-flex items-center gap-1 rounded-full p-1"
              >
                {channels.map((ch) => {
                  const active = selectedChannel === ch;
                  return (
                    <button
                      key={ch}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      disabled={switchingChannel}
                      onClick={() => void handleSwitchChannel(ch)}
                      className={cn(
                        "inline-flex cursor-pointer items-center gap-1.5 rounded-full px-4 py-1.5 text-xs transition-all disabled:opacity-60",
                        active
                          ? ch === "wxpay"
                            ? "bg-emerald-600 font-semibold text-white shadow-sm"
                            : "bg-sky-600 font-semibold text-white shadow-sm"
                          : "font-medium text-[#6e6e73] hover:text-[#1d1d1f] dark:text-[#a1a1a6] dark:hover:text-white",
                      )}
                    >
                      <span>
                        {ch === "wxpay"
                          ? t("oioiAccount.checkoutChannelWxpay")
                          : t("oioiAccount.checkoutChannelAlipay")}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* QR or Embedded Window Fallback */}
              {switchingChannel ? (
                <div className="flex h-[208px] w-[208px] flex-col items-center justify-center gap-2 rounded-2xl border border-black/[0.06] bg-white/80 text-xs text-[#6e6e73] dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-[#a1a1a6]">
                  <RefreshCw className="h-5 w-5 animate-spin text-amber-500" />
                  <span>{t("oioiAccount.checkoutRefreshingQr")}</span>
                </div>
              ) : effectiveMode === "qrcode" ? (
                <div className="flex flex-col items-center gap-2.5">
                  <div className="rounded-2xl border border-black/[0.08] bg-white p-3 shadow-sm">
                    <OiOiQrCode
                      value={activeQrCode}
                      size={compact ? 168 : 184}
                      alt={
                        selectedChannel === "alipay"
                          ? t("oioiAccount.checkoutQrAltAlipay")
                          : t("oioiAccount.checkoutQrAltWxpay")
                      }
                    />
                  </div>
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[#515154] dark:text-[#d2d2d7]">
                    <QrCode className="h-3.5 w-3.5 text-emerald-500" />
                    <span>
                      {selectedChannel === "alipay"
                        ? t("oioiAccount.checkoutScanAlipayHint")
                        : t("oioiAccount.checkoutScanWxpayHint")}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="flex w-full flex-col items-center gap-3 rounded-2xl border border-black/[0.08] bg-white/75 px-4 py-6 text-center dark:border-white/[0.08] dark:bg-white/[0.04]">
                  <div className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-300">
                    <MonitorSmartphone className="h-5 w-5" />
                  </div>
                  <div className="space-y-1">
                    <div className="text-xs font-semibold text-[#1d1d1f] dark:text-white">
                      {t("oioiAccount.checkoutWebviewTitle")}
                    </div>
                    <div className="text-[11px] text-[#6e6e73] dark:text-[#a1a1a6]">
                      {t("oioiAccount.checkoutWebviewDesc")}
                    </div>
                  </div>
                  {activePayUrl ? (
                    <Button
                      type="button"
                      size="sm"
                      className="rounded-full"
                      disabled={openingWindow}
                      onClick={() => void handleOpenInAppWindow(activePayUrl)}
                    >
                      <MonitorSmartphone className="me-1.5 h-3.5 w-3.5" />
                      {t("oioiAccount.checkoutReopenWindowBtn")}
                    </Button>
                  ) : null}
                </div>
              )}

              {channelError ? (
                <div className="w-full rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-center text-[11px] text-destructive">
                  {channelError}
                </div>
              ) : null}

              {/* Polling status + action button */}
              <div className="flex w-full flex-col items-center gap-2.5">
                <div className="flex items-center gap-1.5 text-[11px] text-[#6e6e73] dark:text-[#a1a1a6]">
                  {polling ? (
                    <RefreshCw className="h-3 w-3 animate-spin text-amber-500" />
                  ) : null}
                  <span>
                    {polling
                      ? t("oioiAccount.subPollingText")
                      : pollExpired
                        ? t("oioiAccount.subPollExpiredText")
                        : t("oioiAccount.subWaitingCheckText")}
                  </span>
                </div>

                <button
                  type="button"
                  disabled={checking}
                  onClick={() => void onCheckNow()}
                  className="gold-recharge-btn inline-flex h-9 w-full max-w-[220px] cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 text-xs font-bold transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <RefreshCw
                    className={cn("h-3.5 w-3.5", checking && "animate-spin")}
                  />
                  <span>
                    {isPaid
                      ? t("oioiAccount.subRetryBind")
                      : t("oioiAccount.checkoutCheckPaidBtn")}
                  </span>
                </button>

                {activePayUrl ? (
                  <button
                    type="button"
                    onClick={() => void handleOpenExternalFallback()}
                    className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-[#86868b] underline-offset-2 transition-colors hover:text-[#1d1d1f] hover:underline dark:hover:text-white"
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>{t("oioiAccount.checkoutBrowserFallbackLink")}</span>
                  </button>
                ) : null}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
