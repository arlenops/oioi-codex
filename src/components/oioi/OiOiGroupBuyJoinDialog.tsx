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
  const celebratedRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  const tRef = useRef(t);
  tRef.current = t;
  const targetRef = useRef(target);
  targetRef.current = target;
  const activeGroupNo = target?.groupNo ?? "";

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const initJoinOrder = useCallback(async () => {
    const currentTarget = targetRef.current;
    if (!currentTarget) return;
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
      if (updated.fulfillStatus === "fulfilled") {
        setPolling(false);
        setPollExpired(false);
        void oioiAccountApi.closePaymentWindow().catch(() => {});
        if (!celebratedRef.current.has(updated.orderNo)) {
          celebratedRef.current.add(updated.orderNo);
          launchCelebrationFireworks("group_done");
          toast.success(
            t("oioiAccount.groupCompletedToast", {
              plan: updated.planName || target?.planName || "",
            }),
          );
          onCompleted?.(updated.subscription, updated.balance, groupBuy);
        }
      }
    },
    [groupBuy, onCompleted, t, target?.planName],
  );

  useEffect(() => {
    if (!open || !session || session.fulfillStatus === "fulfilled") {
      setPolling(false);
      return;
    }
    setPolling(true);
    setPollExpired(false);
    let cancelled = false;
    let attempts = 0;

    const timer = window.setInterval(() => {
      if (cancelled) return;
      attempts += 1;
      if (attempts > MAX_POLL_ATTEMPTS) {
        window.clearInterval(timer);
        if (!cancelled) {
          setPolling(false);
          setPollExpired(true);
        }
        return;
      }
      oioiAccountApi
        .getOrder(session.orderNo)
        .then((res) => {
          if (cancelled) return;
          applyOrder(res);
          if (res.fulfillStatus === "fulfilled") {
            window.clearInterval(timer);
          }
        })
        .catch(() => {
          // ignore transient poll errors
        });
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [open, session?.orderNo, session?.fulfillStatus, applyOrder]);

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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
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
            onClick={() => onOpenChange(false)}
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
              settledDescription={t("oioiAccount.groupCompletedDesc")}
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
