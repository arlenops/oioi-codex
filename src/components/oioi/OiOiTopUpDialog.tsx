import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Crown,
  ExternalLink,
  History,
  RefreshCw,
} from "lucide-react";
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
import { toast } from "@/lib/toast";
import {
  oioiAccountApi,
  type OiOiBalanceSummary,
  type OiOiCodexOrderView,
  type OiOiCodexPlan,
  type OiOiCodexPlansView,
  type OiOiSubscriptionSummary,
} from "@/lib/api/oioiAccount";
import {
  formatQuotaResetPeriod,
  formatShortQuotaUsd,
  formatSubscriptionDuration,
  formatUnixDate,
  resolveUiLang,
} from "@/components/oioi/subscriptionFormat";

interface OiOiTopUpDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subscription?: OiOiSubscriptionSummary | null;
  onSubscriptionUpdated: (
    subscription?: OiOiSubscriptionSummary | null,
    balance?: OiOiBalanceSummary | null,
  ) => void;
  onOpenInvoiceTicket?: () => void;
}

interface ActiveCheckoutOrder {
  orderNo: string;
  paymentUrl?: string;
  planName: string;
  planType: string;
  quotaUsd: number;
  unlimitedQuota?: boolean;
  durationUnit?: string;
  durationValue?: number;
  customSeconds?: number;
  quotaResetPeriod?: string;
  upgradeGroup?: string;
  subscriptionEndAt?: number;
  amount: string;
  payStatus: string;
  fulfillStatus: string;
  fulfillError?: string;
}

const POLL_INTERVAL_MS = 2000;
const MAX_POLL_ATTEMPTS = 150;

function errMsg(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) return err.message;
  if (typeof err === "string" && err.trim()) return err;
  return fallback;
}

function formatDate(iso: string | null | undefined, locale: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(locale, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function OiOiTopUpDialog({
  open,
  onOpenChange,
  subscription,
  onSubscriptionUpdated,
  onOpenInvoiceTicket,
}: OiOiTopUpDialogProps) {
  const { t, i18n } = useTranslation();
  const uiLang = resolveUiLang(i18n.language);
  const dateLocale = uiLang === "en" ? "en-US" : "zh-CN";

  const [tab, setTab] = useState<"plans" | "orders">("plans");
  const [loadingPlans, setLoadingPlans] = useState(false);
  const [plansData, setPlansData] = useState<OiOiCodexPlansView | null>(null);
  const [plansError, setPlansError] = useState<string | null>(null);

  const [loadingOrders, setLoadingOrders] = useState(false);
  const [orders, setOrders] = useState<OiOiCodexOrderView[]>([]);
  const [checkingOrderNo, setCheckingOrderNo] = useState<string | null>(null);

  const [creatingPlanId, setCreatingPlanId] = useState<number | null>(null);
  const [activeOrder, setActiveOrder] = useState<ActiveCheckoutOrder | null>(
    null,
  );
  const [polling, setPolling] = useState(false);
  const [pollExpired, setPollExpired] = useState(false);

  const notifiedOrdersRef = useRef<Set<string>>(new Set());

  const renderOrderBadge = useCallback(
    (order: {
      payStatus: string;
      fulfillStatus: string;
      planType?: string;
    }) => {
      if (order.fulfillStatus === "fulfilled") {
        return (
          <Badge
            variant="outline"
            className="border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
          >
            {order.planType === "subscription"
              ? t("oioiAccount.subOrderStatusFulfilled")
              : t("oioiAccount.subOrderStatusLegacyFulfilled")}
          </Badge>
        );
      }
      if (order.payStatus === "paid") {
        if (order.fulfillStatus === "failed") {
          return (
            <Badge variant="destructive">
              {t("oioiAccount.subOrderStatusPaidFailed")}
            </Badge>
          );
        }
        return (
          <Badge variant="secondary">
            {t("oioiAccount.subOrderStatusPaidBinding")}
          </Badge>
        );
      }
      return (
        <Badge variant="outline">
          {t("oioiAccount.subOrderStatusPending")}
        </Badge>
      );
    },
    [t],
  );

  const loadPlans = useCallback(async () => {
    setLoadingPlans(true);
    setPlansError(null);
    try {
      const res = await oioiAccountApi.listPlans();
      setPlansData(res);
    } catch (err) {
      setPlansError(errMsg(err, t("oioiAccount.subLoadPlansFailed")));
    } finally {
      setLoadingPlans(false);
    }
  }, [t]);

  const loadOrders = useCallback(async () => {
    setLoadingOrders(true);
    try {
      const list = await oioiAccountApi.listOrders();
      setOrders(list);
    } catch {
      // ignore background order list errors
    } finally {
      setLoadingOrders(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      setPolling(false);
      setPollExpired(false);
      return;
    }
    void loadPlans();
    void loadOrders();
  }, [open, loadPlans, loadOrders]);

  const applyOrderUpdate = useCallback(
    (updated: OiOiCodexOrderView, sourcePaymentUrl?: string) => {
      setActiveOrder((prev) => ({
        orderNo: updated.orderNo,
        paymentUrl: sourcePaymentUrl ?? prev?.paymentUrl,
        planName: updated.planName || prev?.planName || "",
        planType: updated.planType || prev?.planType || "subscription",
        quotaUsd: updated.quotaUsd ?? prev?.quotaUsd ?? 0,
        unlimitedQuota: updated.unlimitedQuota ?? prev?.unlimitedQuota,
        durationUnit: updated.durationUnit || prev?.durationUnit,
        durationValue: updated.durationValue ?? prev?.durationValue,
        customSeconds: updated.customSeconds ?? prev?.customSeconds,
        quotaResetPeriod: updated.quotaResetPeriod || prev?.quotaResetPeriod,
        upgradeGroup: updated.upgradeGroup || prev?.upgradeGroup,
        subscriptionEndAt: updated.subscriptionEndAt ?? prev?.subscriptionEndAt,
        amount: updated.amount || prev?.amount || "0.00",
        payStatus: updated.payStatus,
        fulfillStatus: updated.fulfillStatus,
        fulfillError: updated.fulfillError,
      }));
      setOrders((prev) => {
        const idx = prev.findIndex((o) => o.orderNo === updated.orderNo);
        if (idx === -1) return [updated, ...prev];
        const next = [...prev];
        next[idx] = updated;
        return next;
      });
      if (updated.fulfillStatus === "fulfilled") {
        setPolling(false);
        setPollExpired(false);
        if (!notifiedOrdersRef.current.has(updated.orderNo)) {
          notifiedOrdersRef.current.add(updated.orderNo);
          toast.success(
            t("oioiAccount.subActivatedToast", { plan: updated.planName }),
          );
          onSubscriptionUpdated(updated.subscription, updated.balance);
        }
      }
    },
    [onSubscriptionUpdated, t],
  );

  useEffect(() => {
    if (!open || !activeOrder || activeOrder.fulfillStatus === "fulfilled") {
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
        .getOrder(activeOrder.orderNo)
        .then((res) => {
          if (cancelled) return;
          applyOrderUpdate(res);
          if (res.fulfillStatus === "fulfilled") {
            window.clearInterval(timer);
          }
        })
        .catch(() => {
          // continue polling on transient errors
        });
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [
    open,
    activeOrder?.orderNo,
    activeOrder?.fulfillStatus,
    applyOrderUpdate,
  ]);

  const handleBuyPlan = async (plan: OiOiCodexPlan) => {
    setCreatingPlanId(plan.id);
    try {
      const created = await oioiAccountApi.createOrder(plan.id);
      setActiveOrder({
        orderNo: created.orderNo,
        paymentUrl: created.paymentUrl,
        planName: created.planName || plan.name,
        planType: created.planType || plan.planType || "subscription",
        quotaUsd: created.quotaUsd ?? plan.quotaUsd,
        unlimitedQuota: created.unlimitedQuota ?? plan.unlimitedQuota,
        durationUnit: created.durationUnit || plan.durationUnit,
        durationValue: created.durationValue ?? plan.durationValue,
        customSeconds: created.customSeconds ?? plan.customSeconds,
        quotaResetPeriod: created.quotaResetPeriod || plan.quotaResetPeriod,
        upgradeGroup: created.upgradeGroup || plan.upgradeGroup,
        amount: created.amount || plan.amount,
        payStatus: created.payStatus,
        fulfillStatus: created.fulfillStatus,
      });
      setPollExpired(false);
      toast.success(t("oioiAccount.subCreatedPayToast"));
      void loadOrders();
    } catch (err) {
      toast.error(errMsg(err, t("oioiAccount.subCreateOrderFailed")));
    } finally {
      setCreatingPlanId(null);
    }
  };

  const handleCheckOrderNow = async (orderNo: string, fromHistory = false) => {
    setCheckingOrderNo(orderNo);
    try {
      const res = await oioiAccountApi.getOrder(orderNo);
      if (fromHistory) {
        setOrders((prev) =>
          prev.map((o) => (o.orderNo === res.orderNo ? res : o)),
        );
        if (res.fulfillStatus === "fulfilled") {
          toast.success(
            t("oioiAccount.subOrderActivatedToast", { orderNo: res.orderNo }),
          );
          onSubscriptionUpdated(res.subscription, res.balance);
        } else if (res.payStatus === "paid") {
          toast.error(
            res.fulfillError || t("oioiAccount.subOrderStatusPaidBinding"),
          );
        } else {
          toast.error(t("oioiAccount.subOrderStatusPending"));
        }
      } else {
        applyOrderUpdate(res);
        if (res.fulfillStatus !== "fulfilled") {
          if (res.payStatus === "paid") {
            toast.error(
              res.fulfillError || t("oioiAccount.subActiveOrderTitlePaid"),
            );
          } else {
            toast.error(t("oioiAccount.subActiveOrderTitlePending"));
          }
        }
      }
    } catch (err) {
      toast.error(errMsg(err, t("oioiAccount.statusRefreshFailed")));
    } finally {
      setCheckingOrderNo(null);
    }
  };

  const handleReopenPaymentUrl = async () => {
    if (!activeOrder?.paymentUrl) return;
    try {
      await oioiAccountApi.openPaymentUrl(activeOrder.paymentUrl);
    } catch (err) {
      toast.error(errMsg(err, t("oioiAccount.subCreateOrderFailed")));
    }
  };

  const activePlanBadge = subscription?.hasActive
    ? subscription.primaryPlanTitle ||
      t("oioiAccount.activeSubscriptionFallback")
    : "";

  const formatSpecText = (item: {
    planType?: string;
    durationUnit?: string;
    durationValue?: number;
    customSeconds?: number;
    unlimitedQuota?: boolean;
    quotaUsd?: number;
  }) => {
    const quotaText = item.unlimitedQuota
      ? t("oioiAccount.unlimitedQuota")
      : formatShortQuotaUsd(item.quotaUsd);
    if (item.planType === "subscription") {
      const durationText = formatSubscriptionDuration(
        item.durationUnit,
        item.durationValue,
        item.customSeconds,
        uiLang,
      );
      return `${durationText} · ${quotaText}`;
    }
    return quotaText;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-[1040px]">
        <DialogHeader>
          <div className="flex items-center justify-between gap-3">
            <div>
              <DialogTitle className="flex flex-wrap items-center gap-2">
                <Crown className="h-4 w-4 text-amber-500" />
                <span>{t("oioiAccount.subDialogTitle")}</span>
                {activePlanBadge ? (
                  <Badge
                    variant="secondary"
                    className="rounded-full text-[11px] font-normal"
                  >
                    {activePlanBadge}
                  </Badge>
                ) : null}
              </DialogTitle>
              <DialogDescription className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>{t("oioiAccount.subPaymentNotice")}</span>
                {onOpenInvoiceTicket ? (
                  <button
                    type="button"
                    onClick={onOpenInvoiceTicket}
                    className="inline-flex items-center font-medium text-[#0d0d0d] underline underline-offset-2 hover:opacity-80 dark:text-white"
                  >
                    {t("oioiAccount.subOpenInvoiceTicket")}
                  </button>
                ) : null}
              </DialogDescription>
            </div>
            <div className="flex shrink-0 items-center gap-1 rounded-lg border border-border bg-subtle/50 p-0.5">
              <button
                type="button"
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  tab === "plans"
                    ? "bg-surface text-fg-1 shadow-sm"
                    : "text-fg-2 hover:text-fg-1"
                }`}
                onClick={() => setTab("plans")}
              >
                <Crown className="me-1 inline h-3.5 w-3.5" />
                {t("oioiAccount.subTabPlans")}
              </button>
              <button
                type="button"
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  tab === "orders"
                    ? "bg-surface text-fg-1 shadow-sm"
                    : "text-fg-2 hover:text-fg-1"
                }`}
                onClick={() => {
                  setTab("orders");
                  void loadOrders();
                }}
              >
                <History className="me-1 inline h-3.5 w-3.5" />
                {t("oioiAccount.subTabOrders")}
              </button>
            </div>
          </div>
        </DialogHeader>

        {/* flex-auto + min-h-0 防止 WebKit 下弹窗高度被压扁 */}
        <div className="flex-auto min-h-0 overflow-y-auto px-6 py-2">
          {tab === "plans" ? (
            activeOrder ? (
              <div className="rounded-xl border border-border bg-subtle/40 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      {activeOrder.fulfillStatus === "fulfilled" ? (
                        <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                      ) : activeOrder.payStatus === "paid" &&
                        activeOrder.fulfillStatus === "failed" ? (
                        <AlertCircle className="h-5 w-5 text-destructive" />
                      ) : (
                        <Clock className="h-5 w-5 text-primary" />
                      )}
                      <h3 className="text-base font-semibold text-fg-1">
                        {activeOrder.fulfillStatus === "fulfilled"
                          ? t("oioiAccount.subActiveOrderTitleDone")
                          : activeOrder.payStatus === "paid"
                            ? t("oioiAccount.subActiveOrderTitlePaid")
                            : t("oioiAccount.subActiveOrderTitlePending")}
                      </h3>
                    </div>
                    <p className="mt-1 font-mono text-xs text-fg-2">
                      {t("oioiAccount.subOrderNo", {
                        orderNo: activeOrder.orderNo,
                      })}
                    </p>
                  </div>
                  {renderOrderBadge(activeOrder)}
                </div>

                <div className="mt-4 grid grid-cols-3 gap-3 rounded-lg border border-border bg-surface p-3 text-center">
                  <div>
                    <div className="text-[11px] text-fg-2">
                      {t("oioiAccount.subFieldPlan")}
                    </div>
                    <div className="mt-0.5 text-sm font-medium text-fg-1">
                      {activeOrder.planName}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-fg-2">
                      {t("oioiAccount.subFieldSpec")}
                    </div>
                    <div className="mt-0.5 text-sm font-semibold text-primary">
                      {formatSpecText(activeOrder)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-fg-2">
                      {t("oioiAccount.subFieldAmount")}
                    </div>
                    <div className="mt-0.5 text-sm font-semibold text-fg-1">
                      ¥{activeOrder.amount}
                    </div>
                  </div>
                </div>

                {activeOrder.fulfillStatus !== "fulfilled" ? (
                  <div className="mt-4 space-y-2 text-xs text-fg-2">
                    <div className="flex items-center gap-2">
                      {polling ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin text-primary" />
                      ) : null}
                      <span>
                        {polling
                          ? t("oioiAccount.subPollingText")
                          : pollExpired
                            ? t("oioiAccount.subPollTimeoutText")
                            : t("oioiAccount.subCheckNowText")}
                      </span>
                    </div>
                    {activeOrder.fulfillError ? (
                      <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                        {activeOrder.fulfillError}（
                        {t("oioiAccount.subIdempotentTip")}）
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                    {t("oioiAccount.subDoneBanner")}
                    {activeOrder.subscriptionEndAt &&
                    activeOrder.subscriptionEndAt > 0
                      ? ` (${t("oioiAccount.expiresAtPrefix")}${formatUnixDate(activeOrder.subscriptionEndAt, uiLang, true)})`
                      : ""}
                  </div>
                )}

                <div className="mt-5 flex flex-wrap items-center gap-2">
                  {activeOrder.fulfillStatus !== "fulfilled" &&
                  activeOrder.paymentUrl ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handleReopenPaymentUrl()}
                    >
                      <ExternalLink className="me-1.5 h-3.5 w-3.5" />
                      {t("oioiAccount.subReopenPay")}
                    </Button>
                  ) : null}
                  {activeOrder.fulfillStatus !== "fulfilled" ? (
                    <Button
                      type="button"
                      size="sm"
                      disabled={checkingOrderNo === activeOrder.orderNo}
                      onClick={() =>
                        void handleCheckOrderNow(activeOrder.orderNo, false)
                      }
                    >
                      <RefreshCw
                        className={`me-1.5 h-3.5 w-3.5 ${
                          checkingOrderNo === activeOrder.orderNo
                            ? "animate-spin"
                            : ""
                        }`}
                      />
                      {activeOrder.payStatus === "paid"
                        ? t("oioiAccount.subRetryBind")
                        : t("oioiAccount.subCheckPaid")}
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setActiveOrder(null);
                      setPolling(false);
                    }}
                  >
                    {t("oioiAccount.subBackToPlans")}
                  </Button>
                </div>
              </div>
            ) : loadingPlans && !plansData ? (
              <div className="flex items-center justify-center py-12 text-sm text-fg-2">
                <RefreshCw className="me-2 h-4 w-4 animate-spin" />
                {t("oioiAccount.subLoadingPlans")}
              </div>
            ) : plansError ? (
              <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive">
                {plansError}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="ms-3"
                  onClick={() => void loadPlans()}
                >
                  {t("oioiAccount.subRetryBtn")}
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                {plansData && !plansData.paymentAvailable ? (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                    {plansData.paymentUnavailableReason ||
                      t("oioiAccount.subPayUnavailable")}
                  </div>
                ) : null}

                {!plansData || plansData.items.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border py-10 text-center text-sm text-fg-2">
                    {t("oioiAccount.subEmptyPlans")}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 min-[860px]:grid-cols-4">
                    {plansData.items.map((plan) => {
                      const busy = creatingPlanId === plan.id;
                      const disabled =
                        busy ||
                        creatingPlanId !== null ||
                        !plansData.paymentAvailable;
                      const durationLabel = formatSubscriptionDuration(
                        plan.durationUnit,
                        plan.durationValue,
                        plan.customSeconds,
                        uiLang,
                      );
                      const resetLabel = formatQuotaResetPeriod(
                        plan.quotaResetPeriod,
                        plan.quotaResetCustomSeconds,
                        uiLang,
                      );
                      const quotaLabel = plan.unlimitedQuota
                        ? t("oioiAccount.unlimitedQuota")
                        : formatShortQuotaUsd(plan.quotaUsd);
                      const displayTotalUsd =
                        (plan.displayTotalQuotaUsd ?? 0) > 0
                          ? plan.displayTotalQuotaUsd!
                          : (plan.displayTotalQuotaCents ?? 0) > 0
                            ? (plan.displayTotalQuotaCents ?? 0) / 100
                            : 0;
                      const weeklyQuotaUsd =
                        plan.weeklyQuotaReset && (plan.weeklyQuotaUsd ?? 0) > 0
                          ? plan.weeklyQuotaUsd!
                          : plan.weeklyQuotaReset &&
                              (plan.weeklyQuotaCents ?? 0) > 0
                            ? (plan.weeklyQuotaCents ?? 0) / 100
                            : 0;
                      const rawResetPeriod = (plan.quotaResetPeriod || "")
                        .trim()
                        .toLowerCase();
                      const showPeriodicReset =
                        plan.weeklyQuotaReset === undefined ||
                        plan.weeklyQuotaReset === true ||
                        (Boolean(rawResetPeriod) &&
                          rawResetPeriod !== "never" &&
                          rawResetPeriod !== "none" &&
                          rawResetPeriod !== "weekly");

                      return (
                        <div
                          key={plan.id}
                          className="flex flex-col justify-between rounded-2xl border border-black/[0.07] bg-[#f9f9f8] p-4 transition hover:border-black/25 dark:border-white/[0.1] dark:bg-[#1c1c1c] dark:hover:border-white/25"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-sm font-semibold text-fg-1">
                                {plan.name}
                              </span>
                              {plan.badge ? (
                                <Badge
                                  variant="secondary"
                                  className="shrink-0 rounded-full text-[11px]"
                                >
                                  {plan.badge}
                                </Badge>
                              ) : null}
                            </div>

                            <div className="mt-2 flex items-baseline gap-1 whitespace-nowrap">
                              <span className="font-mono text-xl font-bold tracking-tight text-fg-1">
                                ¥{plan.amount}
                              </span>
                              <span className="text-xs text-fg-2">
                                / {durationLabel}
                              </span>
                            </div>

                            <ul className="mt-3 space-y-1.5 text-xs text-fg-2">
                              <li className="flex items-center gap-1.5">
                                <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                                <span>
                                  {displayTotalUsd > 0
                                    ? t("oioiAccount.subTotalQuotaLabel", {
                                        value:
                                          formatShortQuotaUsd(displayTotalUsd),
                                      })
                                    : plan.unlimitedQuota
                                      ? quotaLabel
                                      : t("oioiAccount.subCycleQuotaLabel", {
                                          value: quotaLabel,
                                        })}
                                </span>
                              </li>
                              {plan.weeklyQuotaReset && weeklyQuotaUsd > 0 ? (
                                <li className="flex items-center gap-1.5">
                                  <Clock className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                                  <span>
                                    {t("oioiAccount.subWeeklyLimitLabel", {
                                      value:
                                        formatShortQuotaUsd(weeklyQuotaUsd),
                                    })}
                                  </span>
                                </li>
                              ) : showPeriodicReset ? (
                                <li className="flex items-center gap-1.5">
                                  <Clock className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                                  <span>{resetLabel}</span>
                                </li>
                              ) : null}
                              {plan.upgradeGroup ? (
                                <li className="flex items-center gap-1.5">
                                  <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                                  <span>
                                    {t("oioiAccount.subGroupUpgradeLabel", {
                                      group: plan.upgradeGroup,
                                    })}
                                  </span>
                                </li>
                              ) : null}
                              {plan.maxPurchasePerUser &&
                              plan.maxPurchasePerUser > 0 ? (
                                <li className="flex items-center gap-1.5">
                                  <Check className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                                  <span>
                                    {t("oioiAccount.subPurchaseLimitLabel", {
                                      count: plan.maxPurchasePerUser,
                                    })}
                                  </span>
                                </li>
                              ) : null}
                            </ul>

                            {plan.description ? (
                              <p className="mt-2.5 border-t border-black/[0.06] pt-2 text-xs leading-relaxed text-fg-2 dark:border-white/[0.08]">
                                {plan.description}
                              </p>
                            ) : null}
                          </div>

                          <Button
                            type="button"
                            className="mt-4 w-full whitespace-nowrap rounded-full"
                            size="sm"
                            disabled={disabled}
                            onClick={() => void handleBuyPlan(plan)}
                          >
                            {busy ? (
                              <>
                                <RefreshCw className="me-1.5 h-3.5 w-3.5 animate-spin" />
                                {t("oioiAccount.subCreatingOrder")}
                              </>
                            ) : (
                              t("oioiAccount.subBuyButton", {
                                amount: plan.amount,
                              })
                            )}
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )
          ) : loadingOrders && orders.length === 0 ? (
            <div className="flex items-center justify-center py-12 text-sm text-fg-2">
              <RefreshCw className="me-2 h-4 w-4 animate-spin" />
              {t("oioiAccount.subLoadingOrders")}
            </div>
          ) : orders.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border py-10 text-center text-sm text-fg-2">
              {t("oioiAccount.subEmptyOrders")}
            </div>
          ) : (
            <div className="space-y-2">
              {orders.map((ord) => (
                <div
                  key={ord.orderNo}
                  className="flex flex-col gap-2 rounded-lg border border-border bg-subtle/30 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-fg-1">
                        {ord.planName}
                      </span>
                      <span className="text-xs font-semibold text-primary">
                        {formatSpecText(ord)}
                      </span>
                      <span className="text-xs text-fg-2">¥{ord.amount}</span>
                      {renderOrderBadge(ord)}
                    </div>
                    <div className="mt-1 truncate font-mono text-[11px] text-fg-2">
                      {ord.orderNo} · {formatDate(ord.createdAt, dateLocale)}
                      {ord.subscriptionEndAt && ord.subscriptionEndAt > 0
                        ? ` · ${t("oioiAccount.expiresAtPrefix")}${formatUnixDate(ord.subscriptionEndAt, uiLang, true)}`
                        : ""}
                    </div>
                  </div>
                  {ord.fulfillStatus !== "fulfilled" ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={checkingOrderNo === ord.orderNo}
                      onClick={() =>
                        void handleCheckOrderNow(ord.orderNo, true)
                      }
                    >
                      <RefreshCw
                        className={`me-1 h-3 w-3 ${
                          checkingOrderNo === ord.orderNo ? "animate-spin" : ""
                        }`}
                      />
                      {t("oioiAccount.subCheckNowBtn")}
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>

        <DialogFooter className="justify-end border-t border-border">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            {t("oioiAccount.subClose")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
