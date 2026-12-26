import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, RefreshCw, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  OiOiInAppCheckoutPanel,
  type CheckoutSessionInfo,
} from "@/components/oioi/OiOiInAppCheckoutPanel";
import { toast } from "@/lib/toast";
import { markGroupBuyCelebrated } from "@/lib/oioiGroupCelebration";
import { launchCelebrationFireworks } from "@/utils/celebrationFireworks";
import { sanitizeUpstreamBrandingText } from "@/utils/errorUtils";
import {
  oioiAccountApi,
  type OiOiBalanceSummary,
  type OiOiCodexOrderView,
  type OiOiGroupBuyView,
  type OiOiPayChannel,
  type OiOiSubscriptionSummary,
} from "@/lib/api/oioiAccount";

const POLL_INTERVAL_MS = 2000;
const MAX_POLL_ATTEMPTS = 150;
const GROUP_COMPLETE_RETURN_HOME_DELAY_MS = 1000;

export interface GroupBuyJoinTarget {
  groupNo: string;
  planName: string;
  planSpec?: string;
  leaderDisplayName?: string;
  groupAmount: string;
  discountBps?: number;
  refundFeeBps?: number;
  expiresAt?: string | null;
}

export interface OiOiGroupBuyJoinDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: GroupBuyJoinTarget | null;
  availablePayChannels?: readonly OiOiPayChannel[];
  onCompleted?: (
    subscription?: OiOiSubscriptionSummary | null,
    balance?: OiOiBalanceSummary | null,
    groupBuy?: OiOiGroupBuyView | null,
  ) => void;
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

export function OiOiGroupBuyJoinDialog({
  open,
  onOpenChange,
  target,
  availablePayChannels,
  onCompleted,
}: OiOiGroupBuyJoinDialogProps) {
  const { t } = useTranslation();
  const [creating, setCreating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [groupBuy, setGroupBuy] = useState<OiOiGroupBuyView | null>(null);
  const [session, setSession] = useState<CheckoutSessionInfo | null>(null);
  const [polling, setPolling] = useState(false);
  const [pollExpired, setPollExpired] = useState(false);
  const [checking, setChecking] = useState(false);
  const [returningHome, setReturningHome] = useState(false);
  const celebratedRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  const returnHomeTimerRef = useRef<number | null>(null);
  const pendingCompletionRef = useRef<{
    subscription?: OiOiSubscriptionSummary | null;
    balance?: OiOiBalanceSummary | null;
    groupBuy?: OiOiGroupBuyView | null;
  } | null>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const onCompletedRef = useRef(onCompleted);
  onCompletedRef.current = onCompleted;
  const tRef = useRef(t);
  tRef.current = t;
  const targetRef = useRef(target);
  targetRef.current = target;
  const activeGroupNo = target?.groupNo ?? "";

  const clearReturnHomeTimer = useCallback(() => {
    if (returnHomeTimerRef.current !== null) {
      window.clearTimeout(returnHomeTimerRef.current);
      returnHomeTimerRef.current = null;
    }
  }, []);

  const flushReturnHome = useCallback(() => {
    clearReturnHomeTimer();
    const payload = pendingCompletionRef.current;
    if (!payload) return;
    pendingCompletionRef.current = null;
    setReturningHome(false);
    onOpenChangeRef.current(false);
    onCompletedRef.current?.(
      payload.subscription,
      payload.balance,
      payload.groupBuy,
    );
    launchCelebrationFireworks("group_done");
  }, [clearReturnHomeTimer]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearReturnHomeTimer();
    };
  }, [clearReturnHomeTimer]);

  const initJoinOrder = useCallback(async () => {
    const currentTarget = targetRef.current;
    if (!currentTarget) return;
    clearReturnHomeTimer();
    pendingCompletionRef.current = null;
    setReturningHome(false);
    setCreating(true);
    setErrorMsg(null);
    setSession(null);
    setGroupBuy(null);
    setPollExpired(false);
    try {
      const res = await oioiAccountApi.joinGroupBuyOrder(
        currentTarget.groupNo,
        {
          payChannel: "wxpay",
          checkoutMode: "qrcode",
        },
      );
      if (!mountedRef.current) return;
      setGroupBuy(res.groupBuy);
      setSession({
        orderNo: res.orderNo,
        planName:
          res.order?.planName ||
          res.groupBuy.planName ||
          currentTarget.planName,
        specText: currentTarget.planSpec,
        amount:
          res.amount || res.groupBuy.groupAmount || currentTarget.groupAmount,
        payStatus: res.payStatus,
        fulfillStatus: res.fulfillStatus,
        paymentUrl: res.paymentUrl,
        checkoutMode: res.checkoutMode,
        payChannel: res.payChannel || "wxpay",
        qrCodeUrl: res.qrCodeUrl,
        payUrl: res.payUrl,
      });
    } catch (err) {
      if (!mountedRef.current) return;
      setErrorMsg(
        errMsg(err, tRef.current("oioiAccount.groupJoinOrderFailed")),
      );
    } finally {
      if (mountedRef.current) {
        setCreating(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!open || !activeGroupNo) {
      setPolling(false);
      return;
    }
    void initJoinOrder();
  }, [open, activeGroupNo, initJoinOrder]);

  const applyOrder = useCallback(
    (updated: OiOiCodexOrderView) => {
      setSession((prev) =>
        prev
          ? {
              ...prev,
              payStatus: updated.payStatus,
              fulfillStatus: updated.fulfillStatus,
              fulfillError: updated.fulfillError,
              amount: updated.amount || prev.amount,
            }
          : prev,
      );
      if (updated.fulfillStatus === "group_expired") {
        setPolling(false);
        setPollExpired(false);
        void oioiAccountApi.closePaymentWindow().catch(() => {});
        return;
      }
      if (updated.fulfillStatus === "fulfilled") {
        setPolling(false);
        setPollExpired(false);
        void oioiAccountApi.closePaymentWindow().catch(() => {});
        if (!celebratedRef.current.has(updated.orderNo)) {
          celebratedRef.current.add(updated.orderNo);
          if (targetRef.current?.groupNo) {
            markGroupBuyCelebrated(targetRef.current.groupNo);
          }
          pendingCompletionRef.current = {
            subscription: updated.subscription,
            balance: updated.balance,
            groupBuy,
          };
          setReturningHome(true);
          toast.success(t("oioiAccount.groupCompletedReturningHomeToast"));
          clearReturnHomeTimer();
          returnHomeTimerRef.current = window.setTimeout(() => {
            flushReturnHome();
          }, GROUP_COMPLETE_RETURN_HOME_DELAY_MS);
        }
      }
    },
    [clearReturnHomeTimer, flushReturnHome, groupBuy, t],
  );

  const applyOrderRef = useRef(applyOrder);
  applyOrderRef.current = applyOrder;

  useEffect(() => {
    if (
      !open ||
      !session ||
      session.fulfillStatus === "fulfilled" ||
      session.fulfillStatus === "group_expired"
    ) {
      setPolling(false);
      return;
    }
    const orderNo = session.orderNo;
    setPolling(true);
    setPollExpired(false);
    let cancelled = false;
    let inFlight = false;
    let attempts = 0;

    const runPoll = async (fromResume: boolean) => {
      if (cancelled || inFlight) return;
      if (!fromResume) {
        attempts += 1;
        if (attempts > MAX_POLL_ATTEMPTS) {
          window.clearInterval(timer);
          if (!cancelled) {
            setPolling(false);
            setPollExpired(true);
          }
          return;
        }
      }
      inFlight = true;
      try {
        const res = await oioiAccountApi.getOrder(orderNo);
        if (cancelled) return;
        applyOrderRef.current(res);
        if (
          res.fulfillStatus === "fulfilled" ||
          res.fulfillStatus === "group_expired"
        ) {
          window.clearInterval(timer);
        }
      } catch {
        // ignore transient poll errors
      } finally {
        inFlight = false;
      }
    };

    const timer = window.setInterval(() => {
      void runPoll(false);
    }, POLL_INTERVAL_MS);

    const handleResume = () => {
      if (document.visibilityState === "visible") {
        void runPoll(true);
      }
    };

    window.addEventListener("focus", handleResume);
    document.addEventListener("visibilitychange", handleResume);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", handleResume);
      document.removeEventListener("visibilitychange", handleResume);
    };
  }, [open, session?.orderNo, session?.fulfillStatus]);

  const handleCheckNow = async () => {
    if (!session || checking) return;
    setChecking(true);
    try {
      const updated = await oioiAccountApi.getOrder(session.orderNo);
      applyOrder(updated);
      if (updated.fulfillStatus !== "fulfilled") {
        toast.info(
          updated.payStatus === "paid"
            ? t("oioiAccount.subActiveOrderTitlePaid")
            : t("oioiAccount.subActiveOrderTitlePending"),
        );
      }
    } catch (err) {
      toast.error(errMsg(err, t("oioiAccount.subCheckOrderFailed")));
    } finally {
      setChecking(false);
    }
  };

  if (!target) return null;

  const handleDialogOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && pendingCompletionRef.current) {
      flushReturnHome();
      return;
    }
    onOpenChange(nextOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleDialogOpenChange}>
      <DialogContent
        className="apple-modal flex max-h-[92vh] w-[calc(100%-24px)] max-w-[820px] flex-col gap-0 overflow-hidden rounded-[26px] border-0 p-0 shadow-2xl [&>button]:hidden"
        zIndex="top"
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-black/[0.06] px-6 py-4 dark:border-white/[0.08]">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/12 text-rose-600 dark:bg-rose-400/15 dark:text-rose-300">
              <Users className="h-4.5 w-4.5" />
            </span>
            <div className="min-w-0">
              <DialogTitle className="truncate text-base font-bold text-[#1d1d1f] dark:text-white">
                {t("oioiAccount.groupJoinDialogTitle")}
              </DialogTitle>
              <DialogDescription className="truncate text-[11px] text-[#86868b]">
                {t("oioiAccount.groupJoinDialogDesc", {
                  leader:
                    target.leaderDisplayName ||
                    groupBuy?.leaderDisplayName ||
                    t("oioiAccount.groupSeatLeader"),
                  plan: target.planName,
                })}
              </DialogDescription>
            </div>
          </div>

          <button
            type="button"
            aria-label={t("oioiAccount.subCloseAriaLabel")}
            onClick={() => handleDialogOpenChange(false)}
            className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-black/[0.05] text-[#555] hover:bg-black/[0.09] dark:bg-white/10 dark:text-[#ccc]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-auto overflow-y-auto px-5 py-5 sm:px-6">
          {creating ? (
            <div className="flex flex-col items-center justify-center gap-2 py-16 text-sm text-[#6e6e73] dark:text-[#a1a1a6]">
              <RefreshCw className="h-5 w-5 animate-spin text-rose-500" />
              <span>{t("oioiAccount.groupJoinCreating")}</span>
            </div>
          ) : errorMsg ? (
            <div className="space-y-4 rounded-2xl border border-destructive/30 bg-destructive/10 p-5 text-center text-xs text-destructive">
              <AlertCircle className="mx-auto h-6 w-6" />
              <p>{errorMsg}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="rounded-full"
                onClick={() => void initJoinOrder()}
              >
                {t("oioiAccount.subRetryBtn")}
              </Button>
            </div>
          ) : session ? (
            <OiOiInAppCheckoutPanel
              session={session}
              availablePayChannels={availablePayChannels}
              polling={polling}
              pollExpired={pollExpired}
              checking={checking}
              groupBuy={{
                groupNo: target.groupNo,
                role: "invitee",
                discountBps: groupBuy?.discountBps ?? target.discountBps,
                expireHours: groupBuy?.expireHours ?? 24,
                refundFeeBps: groupBuy?.refundFeeBps ?? target.refundFeeBps,
                leaderDisplayName:
                  groupBuy?.leaderDisplayName || target.leaderDisplayName,
                expiresAt: groupBuy?.expiresAt ?? target.expiresAt,
              }}
              settledTitle={t("oioiAccount.groupCompletedTitle")}
              settledDescription={
                returningHome
                  ? t("oioiAccount.groupCompletedReturningHomeDesc")
                  : t("oioiAccount.groupCompletedDesc")
              }
              onSessionChange={(patch) =>
                setSession((prev) => (prev ? { ...prev, ...patch } : prev))
              }
              onCheckNow={handleCheckNow}
            />
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
