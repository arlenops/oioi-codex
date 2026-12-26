import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, Check, Languages, Lock, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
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
  type OiOiCodexOrderView,
  type OiOiDesktopZhEntitlement,
} from "@/lib/api/oioiAccount";

export interface OiOiDesktopZhUnlockDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entitlement: OiOiDesktopZhEntitlement | null;
  onUnlocked: (
    nextEntitlement?: OiOiDesktopZhEntitlement | null,
  ) => void | Promise<void>;
}

type ActiveUnlockOrder = CheckoutSessionInfo;

const POLL_INTERVAL_MS = 2000;
const MAX_POLL_ATTEMPTS = 150;

function extractErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) {
    return sanitizeUpstreamBrandingText(err.message);
  }
  if (typeof err === "string" && err.trim()) {
    return sanitizeUpstreamBrandingText(err);
  }
  return sanitizeUpstreamBrandingText(fallback);
}

/**
 * Formats Fen/Yuan amounts compactly for pill buttons and headings (e.g. 500 -> "5", 550 -> "5.5", 599 -> "5.99").
 */
export function formatCompactYuan(price?: string, priceFen?: number): string {
  let num = Number.NaN;
  if (
    typeof priceFen === "number" &&
    Number.isFinite(priceFen) &&
    priceFen > 0
  ) {
    num = priceFen / 100;
  } else if (typeof price === "string" && price.trim()) {
    num = Number(price.trim());
  }
  if (!Number.isFinite(num) || num <= 0) {
    return "5";
  }
  return num.toFixed(2).replace(/\.?0+$/, "");
}

export function OiOiDesktopZhUnlockDialog({
  open,
  onOpenChange,
  entitlement,
  onUnlocked,
}: OiOiDesktopZhUnlockDialogProps) {
  const { t } = useTranslation();
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [activeOrder, setActiveOrder] = useState<ActiveUnlockOrder | null>(
    null,
  );
  const [polling, setPolling] = useState(false);
  const [pollExpired, setPollExpired] = useState(false);
  const [checkingNow, setCheckingNow] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const notifiedOrdersRef = useRef<Set<string>>(new Set());

  const compactPrice = formatCompactYuan(
    entitlement?.price,
    entitlement?.priceFen,
  );
  const fullPrice =
    entitlement?.price?.trim() ||
    ((entitlement?.priceFen ?? 500) / 100).toFixed(2);
  const paymentAvailable = entitlement?.paymentAvailable ?? true;
  const paymentUnavailableReason =
    entitlement?.paymentUnavailableReason?.trim() ||
    t("oioiAccount.zhUnlockPaymentUnavailableDefault");

  useEffect(() => {
    if (!open) {
      setPolling(false);
      setPollExpired(false);
      return;
    }
    setErrorMsg(null);
    if (!entitlement?.unlocked && activeOrder?.fulfillStatus === "fulfilled") {
      setActiveOrder(null);
    }
  }, [open, entitlement?.unlocked, activeOrder?.fulfillStatus]);

  const applyOrderUpdate = useCallback(
    (updated: OiOiCodexOrderView, sourcePaymentUrl?: string) => {
      const nextFulfilled =
        updated.fulfillStatus === "fulfilled" ||
        Boolean(updated.desktopZhEntitlement?.unlocked);
      setActiveOrder((prev) => ({
        orderNo: updated.orderNo,
        planName: prev?.planName || t("oioiAccount.zhLaunchLabel"),
        paymentUrl: sourcePaymentUrl ?? prev?.paymentUrl,
        checkoutMode: prev?.checkoutMode,
        payChannel: prev?.payChannel,
        qrCodeUrl: prev?.qrCodeUrl,
        payUrl: prev?.payUrl,
        amount: updated.amount || prev?.amount || fullPrice,
        payStatus: updated.payStatus,
        fulfillStatus: nextFulfilled ? "fulfilled" : updated.fulfillStatus,
        fulfillError: updated.fulfillError,
      }));
      if (nextFulfilled) {
        setPolling(false);
        setPollExpired(false);
        if (typeof oioiAccountApi.closePaymentWindow === "function") {
          void oioiAccountApi.closePaymentWindow().catch(() => {});
        }
        if (!notifiedOrdersRef.current.has(updated.orderNo)) {
          notifiedOrdersRef.current.add(updated.orderNo);
          launchCelebrationFireworks("paid");
          void Promise.resolve(
            onUnlocked(updated.desktopZhEntitlement),
          ).finally(() => {
            onOpenChange(false);
          });
        }
      }
    },
    [fullPrice, onOpenChange, onUnlocked, t],
  );

  const applyOrderUpdateRef = useRef(applyOrderUpdate);
  applyOrderUpdateRef.current = applyOrderUpdate;

  useEffect(() => {
    if (!open || !activeOrder || activeOrder.fulfillStatus === "fulfilled") {
      setPolling(false);
      return;
    }
    const orderNo = activeOrder.orderNo;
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
        const updated = await oioiAccountApi.getOrder(orderNo);
        if (cancelled) return;
        applyOrderUpdateRef.current(updated);
        if (updated.fulfillStatus === "fulfilled") {
          window.clearInterval(timer);
        }
      } catch {
        // 轮询期间忽略瞬时网络波动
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
  }, [open, activeOrder?.orderNo, activeOrder?.fulfillStatus]);

  const handleCreateOrder = async () => {
    if (creatingOrder || !paymentAvailable) return;
    setCreatingOrder(true);
    setErrorMsg(null);
    try {
      const created = await oioiAccountApi.createDesktopZhOrder({
        payChannel: "wxpay",
        checkoutMode: "qrcode",
      });
      setActiveOrder({
        orderNo: created.orderNo,
        planName: created.planName || t("oioiAccount.zhLaunchLabel"),
        paymentUrl: created.paymentUrl,
        checkoutMode: created.checkoutMode,
        payChannel: created.payChannel || "wxpay",
        qrCodeUrl: created.qrCodeUrl,
        payUrl: created.payUrl,
        amount: created.amount || fullPrice,
        payStatus: created.payStatus,
        fulfillStatus: created.fulfillStatus,
      });
      toast.info(t("oioiAccount.zhUnlockOrderCreated"));
    } catch (err) {
      const msg = extractErrorMessage(
        err,
        t("oioiAccount.zhUnlockOrderCreateFailed"),
      );
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setCreatingOrder(false);
    }
  };

  const handleCheckNow = async () => {
    if (!activeOrder || checkingNow) return;
    setCheckingNow(true);
    try {
      const updated = await oioiAccountApi.getOrder(activeOrder.orderNo);
      applyOrderUpdate(updated);
      if (
        updated.fulfillStatus !== "fulfilled" &&
        !updated.desktopZhEntitlement?.unlocked
      ) {
        toast.info(t("oioiAccount.zhUnlockStillPendingToast"));
      }
    } catch (err) {
      toast.error(
        extractErrorMessage(err, t("oioiAccount.subCheckOrderFailed")),
      );
    } finally {
      setCheckingNow(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={`w-[calc(100vw-2rem)] ${activeOrder ? "max-w-[520px]" : "max-w-[480px]"}`}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Languages className="h-4 w-4 text-primary" />
            <span>{t("oioiAccount.zhUnlockDialogTitle")}</span>
            <Badge
              variant="secondary"
              className="rounded-full text-[11px] font-medium"
            >
              {t("oioiAccount.zhUnlockPermanentBadge")}
            </Badge>
          </DialogTitle>
          <DialogDescription>
            {t("oioiAccount.zhUnlockDialogDesc")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 px-6 py-2">
          {!activeOrder ? (
            <>
              <div className="rounded-xl border border-black/[0.08] bg-[#f9f9f8] p-4 dark:border-white/[0.08] dark:bg-[#1a1a1a]">
                <div className="flex items-baseline justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-fg-1">
                      {t("oioiAccount.zhLaunchLabel")}
                    </div>
                    <div className="mt-0.5 text-xs text-fg-2">
                      {t("oioiAccount.zhUnlockAccountScopeTip")}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono text-2xl font-bold tracking-tight text-fg-1">
                      ¥{compactPrice}
                    </div>
                    <div className="text-[11px] text-fg-2">
                      {t("oioiAccount.zhUnlockOneTimeLabel")}
                    </div>
                  </div>
                </div>

                <ul className="mt-3.5 space-y-2 border-t border-black/[0.06] pt-3 text-xs text-fg-2 dark:border-white/[0.08]">
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    <span>{t("oioiAccount.zhUnlockPointNoProxy")}</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    <span>{t("oioiAccount.zhUnlockPointNonIntrusive")}</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    <span>{t("oioiAccount.zhUnlockPointPermanent")}</span>
                  </li>
                </ul>
              </div>

              {!paymentAvailable ? (
                <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{paymentUnavailableReason}</span>
                </div>
              ) : null}

              {errorMsg ? (
                <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              ) : null}
            </>
          ) : (
            <OiOiInAppCheckoutPanel
              compact
              session={activeOrder}
              polling={polling}
              pollExpired={pollExpired}
              checking={checkingNow}
              settledTitle={t("oioiAccount.zhUnlockOrderTitleDone")}
              onSessionChange={(patch) =>
                setActiveOrder((prev) => (prev ? { ...prev, ...patch } : prev))
              }
              onCheckNow={handleCheckNow}
            />
          )}
        </div>

        <DialogFooter className="gap-2 border-t border-border sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            {t("oioiAccount.subClose")}
          </Button>
          {!activeOrder ? (
            <Button
              type="button"
              size="sm"
              className="rounded-full"
              disabled={creatingOrder || !paymentAvailable}
              onClick={() => void handleCreateOrder()}
            >
              {creatingOrder ? (
                <>
                  <RefreshCw className="me-1.5 h-3.5 w-3.5 animate-spin" />
                  {t("oioiAccount.subCreatingOrder")}
                </>
              ) : (
                <>
                  <Lock className="me-1.5 h-3.5 w-3.5" />
                  {t("oioiAccount.zhUnlockPayButton", { price: compactPrice })}
                </>
              )}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
