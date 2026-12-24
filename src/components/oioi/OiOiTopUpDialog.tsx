import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Crown,
  ExternalLink,
  Gift,
  History,
  Layers,
  RefreshCw,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/lib/toast";
import { sanitizeUpstreamBrandingText } from "@/utils/errorUtils";
import { OiOiInviteDialog } from "@/components/oioi/OiOiInviteDialog";
import {
  oioiAccountApi,
  type OiOiBalanceSummary,
  type OiOiCodexOrderView,
  type OiOiCodexPlan,
  type OiOiCodexPlanCategory,
  type OiOiCodexPlansView,
  type OiOiSubscriptionSummary,
} from "@/lib/api/oioiAccount";
import {
  formatShortQuotaUsd,
  formatSubscriptionDuration,
  formatUnixDate,
  resolvePlanQuotaDisplay,
  resolveUiLang,
} from "@/components/oioi/subscriptionFormat";
import { cn } from "@/lib/utils";

const POLL_INTERVAL_MS = 2000;
const MAX_POLL_ATTEMPTS = 150;

export type PlanTierStyle = "standard" | "diamond" | "blackgold";

interface OiOiTopUpDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subscription?: OiOiSubscriptionSummary | null;
  onSubscriptionUpdated: (
    subscription?: OiOiSubscriptionSummary | null,
    balance?: OiOiBalanceSummary | null,
  ) => void;
  onOpenInvoiceTicket?: () => void;
  onOpenInvite?: () => void;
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

function errMsg(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) {
    return sanitizeUpstreamBrandingText(err.message);
  }
  if (typeof err === "string" && err.trim()) {
    return sanitizeUpstreamBrandingText(err);
  }
  return sanitizeUpstreamBrandingText(fallback);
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

function classifyPlanTierKeyword(plan: OiOiCodexPlan): PlanTierStyle | null {
  const haystack = `${plan.code} ${plan.name} ${plan.badge}`;
  if (
    /黑金|blackgold|black[-_ ]?gold|至尊|旗舰|flagship|ultra/i.test(haystack)
  ) {
    return "blackgold";
  }
  if (/钻石|diamond|工作推荐|专业|pro\b/i.test(haystack)) {
    return "diamond";
  }
  if (/体验|周卡|铂金|platinum|trial|starter|basic|标准/i.test(haystack)) {
    return "standard";
  }
  return null;
}

export function resolvePlanTierStyle(
  plan: OiOiCodexPlan,
  index: number,
  total: number,
  hasExplicitBlackGold: boolean,
): PlanTierStyle {
  const explicit = classifyPlanTierKeyword(plan);
  if (explicit) return explicit;
  if (!hasExplicitBlackGold) {
    if (total >= 3) {
      if (index === total - 1) return "blackgold";
      if (index === total - 2) return "diamond";
    } else if (total === 2 && index === total - 1) {
      return "blackgold";
    }
  }
  return "standard";
}

export function splitPlanDescription(description: string): {
  lead: string;
  body: string;
} {
  const trimmed = description.trim();
  if (!trimmed) return { lead: "", body: "" };

  const nlIndex = trimmed.indexOf("\n");
  if (nlIndex >= 0) {
    return {
      lead: trimmed.slice(0, nlIndex).trim(),
      body: trimmed.slice(nlIndex + 1).trim(),
    };
  }

  const leadMatch = trimmed.match(
    /^(适合[^\s。，,；;！!]{1,12}(?:\s*[\p{Extended_Pictographic}\uFE0F]+)?)\s*(.+)$/u,
  );
  if (leadMatch) {
    return {
      lead: leadMatch[1].trim(),
      body: leadMatch[2].trim(),
    };
  }

  return { lead: "", body: trimmed };
}

function isGoldCategoryBadge(
  category: OiOiCodexPlanCategory,
  badgeCategories: OiOiCodexPlanCategory[],
): boolean {
  if (
    /年|省|year|annual|vip|特惠/i.test(`${category.name} ${category.badge}`)
  ) {
    return true;
  }
  return (
    badgeCategories.length > 1 &&
    badgeCategories[badgeCategories.length - 1].id === category.id
  );
}

function computeUnitCost(plan: OiOiCodexPlan): string | null {
  if (plan.unlimitedQuota) return null;
  const priceYuan = plan.amountFen / 100;
  const { displayTotalUsd } = resolvePlanQuotaDisplay(plan);
  const effectiveUsd = displayTotalUsd > 0 ? displayTotalUsd : plan.quotaUsd;
  if (
    !Number.isFinite(priceYuan) ||
    !Number.isFinite(effectiveUsd) ||
    priceYuan <= 0 ||
    effectiveUsd <= 0
  ) {
    return null;
  }
  return (priceYuan / effectiveUsd).toFixed(2);
}

function resolveGridClass(count: number): string {
  if (count <= 1) return "mx-auto grid max-w-[360px] grid-cols-1 gap-4";
  if (count === 2) {
    return "mx-auto grid max-w-[740px] grid-cols-1 gap-4 sm:grid-cols-2 items-stretch";
  }
  if (count === 3) {
    return "grid grid-cols-1 gap-4 md:grid-cols-3 items-stretch";
  }
  return "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 items-stretch";
}

export function OiOiTopUpDialog({
  open,
  onOpenChange,
  subscription,
  onSubscriptionUpdated,
  onOpenInvoiceTicket,
  onOpenInvite,
}: OiOiTopUpDialogProps) {
  const { t, i18n } = useTranslation();
  const uiLang = resolveUiLang(i18n.language);
  const dateLocale = uiLang === "en" ? "en-US" : "zh-CN";

  const [tab, setTab] = useState<"plans" | "orders">("plans");
  const [loadingPlans, setLoadingPlans] = useState(false);
  const [plansData, setPlansData] = useState<OiOiCodexPlansView | null>(null);
  const [plansError, setPlansError] = useState<string | null>(null);
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | null>(
    null,
  );

  const [loadingOrders, setLoadingOrders] = useState(false);
  const [orders, setOrders] = useState<OiOiCodexOrderView[]>([]);
  const [checkingOrderNo, setCheckingOrderNo] = useState<string | null>(null);

  const [creatingPlanId, setCreatingPlanId] = useState<number | null>(null);
  const [activeOrder, setActiveOrder] = useState<ActiveCheckoutOrder | null>(
    null,
  );
  const [polling, setPolling] = useState(false);
  const [pollExpired, setPollExpired] = useState(false);
  const [internalInviteOpen, setInternalInviteOpen] = useState(false);

  const notifiedOrdersRef = useRef<Set<string>>(new Set());

  const ownedIdentifiers = useMemo(() => {
    const planIds = new Set<number>();
    const planTitles = new Set<string>();
    const actives = subscription?.activeSubscriptions ?? [];
    for (const sub of actives) {
      if (sub.planId && sub.planId > 0) planIds.add(sub.planId);
      if (sub.planTitle?.trim()) planTitles.add(sub.planTitle.trim());
    }
    if (subscription?.hasActive && actives.length === 0) {
      if (subscription.primaryPlanTitle?.trim()) {
        planTitles.add(subscription.primaryPlanTitle.trim());
      }
    }
    return { planIds, planTitles };
  }, [subscription]);

  const sortedCategories = useMemo<OiOiCodexPlanCategory[]>(() => {
    const raw = plansData?.categories ?? [];
    if (raw.length === 0) return [];
    const sorted = [...raw].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.id - b.id,
    );
    const knownIds = new Set(sorted.map((cat) => cat.id));
    const hasUncategorized = (plansData?.items ?? []).some(
      (plan) => !plan.categoryId || !knownIds.has(plan.categoryId),
    );
    if (hasUncategorized) {
      sorted.push({
        id: 0,
        code: "other",
        name: t("oioiAccount.subCategoryOther"),
        badge: "",
        sortOrder: Number.MAX_SAFE_INTEGER,
      });
    }
    return sorted;
  }, [plansData, t]);

  const badgeCategories = useMemo(
    () => sortedCategories.filter((cat) => cat.badge.trim().length > 0),
    [sortedCategories],
  );

  useEffect(() => {
    if (sortedCategories.length === 0) {
      setSelectedCategoryId(null);
      return;
    }
    setSelectedCategoryId((prev) =>
      prev !== null && sortedCategories.some((cat) => cat.id === prev)
        ? prev
        : sortedCategories[0].id,
    );
  }, [sortedCategories]);

  const visiblePlans = useMemo<OiOiCodexPlan[]>(() => {
    const items = plansData?.items ?? [];
    if (sortedCategories.length === 0 || selectedCategoryId === null) {
      return items;
    }
    if (selectedCategoryId === 0) {
      const knownIds = new Set(
        sortedCategories.filter((cat) => cat.id !== 0).map((cat) => cat.id),
      );
      return items.filter(
        (plan) => !plan.categoryId || !knownIds.has(plan.categoryId),
      );
    }
    return items.filter((plan) => plan.categoryId === selectedCategoryId);
  }, [plansData, sortedCategories, selectedCategoryId]);

  const hasExplicitBlackGold = useMemo(
    () =>
      visiblePlans.some(
        (plan) => classifyPlanTierKeyword(plan) === "blackgold",
      ),
    [visiblePlans],
  );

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
            className="rounded-full border-emerald-500/35 bg-emerald-500/12 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300"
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
            <Badge
              variant="destructive"
              className="rounded-full text-[10px] font-semibold"
            >
              {t("oioiAccount.subOrderStatusPaidFailed")}
            </Badge>
          );
        }
        return (
          <Badge
            variant="secondary"
            className="rounded-full text-[10px] font-semibold"
          >
            {t("oioiAccount.subOrderStatusPaidBinding")}
          </Badge>
        );
      }
      return (
        <Badge
          variant="outline"
          className="rounded-full text-[10px] font-medium text-[#6e6e73] dark:text-[#a1a1a6]"
        >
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
            updated.planType === "feature_unlock"
              ? t("oioiAccount.zhUnlockSuccessToast")
              : t("oioiAccount.subActivatedToast", { plan: updated.planName }),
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
      toast.error(errMsg(err, t("oioiAccount.subOpenPaymentFailed")));
    }
  };

  const handleInviteClick = () => {
    if (onOpenInvite) {
      onOpenInvite();
      return;
    }
    setInternalInviteOpen(true);
  };

  const activePlanTitle = subscription?.hasActive
    ? subscription.primaryPlanTitle ||
      t("oioiAccount.activeSubscriptionFallback")
    : "";
  const extraActiveCount =
    subscription?.activeSubscriptions &&
    subscription.activeSubscriptions.length > 1
      ? subscription.activeSubscriptions.length - 1
      : 0;

  const formatSpecText = (item: {
    planType?: string;
    durationUnit?: string;
    durationValue?: number;
    customSeconds?: number;
    unlimitedQuota?: boolean;
    quotaUsd?: number;
  }) => {
    if (item.planType === "feature_unlock") {
      return t("oioiAccount.featureUnlockSpecLabel");
    }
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
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="apple-modal flex max-h-[92vh] w-[calc(100%-24px)] max-w-[1088px] flex-col gap-0 overflow-hidden rounded-[28px] border-0 p-0 shadow-2xl [&>button]:hidden">
          {/* Modal Header */}
          <div className="shrink-0 border-b border-black/[0.06] px-5 py-3.5 dark:border-white/[0.08] sm:px-7 sm:py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-400/35 bg-gradient-to-br from-amber-300/25 via-amber-400/20 to-yellow-500/20 text-amber-600 shadow-sm dark:text-amber-300">
                  <Crown className="h-5 w-5" />
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <DialogTitle className="text-base font-bold tracking-[-0.02em] text-[#1d1d1f] dark:text-white sm:text-lg">
                    {t("oioiAccount.subDialogTitle")}
                  </DialogTitle>
                  {activePlanTitle ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-gradient-to-r from-[#1d1d1f] to-[#323238] px-2.5 py-0.5 text-[11px] font-semibold text-[#f7d57c] dark:from-amber-400/20 dark:to-yellow-500/15 dark:text-amber-200">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#f5c249]" />
                      <span>
                        {t("oioiAccount.subCurrentPlanPill", {
                          plan: activePlanTitle,
                        })}
                      </span>
                      {extraActiveCount > 0 ? (
                        <span className="opacity-80">
                          {t("oioiAccount.extraActivePlans", {
                            count: extraActiveCount,
                          })}
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                </div>
                <DialogDescription className="sr-only">
                  {t("oioiAccount.subPaymentNotice")}
                </DialogDescription>
              </div>

              <div className="flex items-center gap-2.5">
                <div
                  role="tablist"
                  aria-label={t("oioiAccount.subTabListAriaLabel")}
                  className="apple-pill-track inline-flex items-center rounded-full p-1"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === "plans"}
                    onClick={() => setTab("plans")}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs transition-all",
                      tab === "plans"
                        ? "bg-white/95 font-semibold text-[#1d1d1f] shadow-sm dark:bg-white/15 dark:text-white"
                        : "font-medium text-[#6e6e73] hover:text-[#1d1d1f] dark:text-[#a1a1a6] dark:hover:text-white",
                    )}
                  >
                    <Crown className="h-3.5 w-3.5 text-amber-500" />
                    <span>{t("oioiAccount.subTabPlans")}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === "orders"}
                    onClick={() => {
                      setTab("orders");
                      void loadOrders();
                    }}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs transition-all",
                      tab === "orders"
                        ? "bg-white/95 font-semibold text-[#1d1d1f] shadow-sm dark:bg-white/15 dark:text-white"
                        : "font-medium text-[#6e6e73] hover:text-[#1d1d1f] dark:text-[#a1a1a6] dark:hover:text-white",
                    )}
                  >
                    <History className="h-3.5 w-3.5 opacity-80" />
                    <span>{t("oioiAccount.subTabOrders")}</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  aria-label={t("oioiAccount.subCloseAriaLabel")}
                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-black/[0.05] text-[#555] transition-colors hover:bg-black/[0.09] dark:bg-white/10 dark:text-[#ccc] dark:hover:bg-white/15"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Scrollable Body — flex-auto + min-h-0 防止 WebKit 下弹窗高度被压扁 */}
          <div className="flex-auto min-h-0 overflow-y-auto px-5 pb-4 pt-3 sm:px-6 sm:pb-5 sm:pt-3.5">
            {tab === "plans" ? (
              activeOrder ? (
                <div className="mx-auto max-w-[740px] space-y-4">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveOrder(null);
                      setPolling(false);
                    }}
                    className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[#6e6e73] transition-colors hover:text-[#1d1d1f] dark:text-[#a1a1a6] dark:hover:text-white"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>{t("oioiAccount.subBackToPlans")}</span>
                  </button>

                  <div className="apple-inner-card space-y-5 rounded-[22px] p-5 sm:p-6">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        {activeOrder.fulfillStatus === "fulfilled" ? (
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 className="h-5 w-5" />
                          </span>
                        ) : activeOrder.payStatus === "paid" &&
                          activeOrder.fulfillStatus === "failed" ? (
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-destructive/12 text-destructive">
                            <AlertCircle className="h-5 w-5" />
                          </span>
                        ) : (
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-amber-500/12 text-amber-600 dark:text-amber-400">
                            <Clock className="h-5 w-5" />
                          </span>
                        )}
                        <div>
                          <h3 className="text-base font-bold text-[#1d1d1f] dark:text-white">
                            {activeOrder.fulfillStatus === "fulfilled"
                              ? t("oioiAccount.subActiveOrderTitleDone")
                              : activeOrder.payStatus === "paid"
                                ? t("oioiAccount.subActiveOrderTitlePaid")
                                : t("oioiAccount.subActiveOrderTitlePending")}
                          </h3>
                          <p className="mt-1 font-mono text-xs text-[#6e6e73] dark:text-[#a1a1a6]">
                            {t("oioiAccount.subOrderNo", {
                              orderNo: activeOrder.orderNo,
                            })}
                          </p>
                        </div>
                      </div>
                      {renderOrderBadge(activeOrder)}
                    </div>

                    <div className="grid grid-cols-1 gap-3 rounded-2xl border border-black/[0.06] bg-black/[0.025] p-4 text-center dark:border-white/[0.08] dark:bg-white/[0.04] sm:grid-cols-3">
                      <div>
                        <div className="text-[11px] text-[#6e6e73] dark:text-[#a1a1a6]">
                          {t("oioiAccount.subFieldPlan")}
                        </div>
                        <div className="mt-1 text-sm font-semibold text-[#1d1d1f] dark:text-white">
                          {activeOrder.planName}
                        </div>
                      </div>
                      <div className="border-black/[0.06] dark:border-white/[0.08] sm:border-x">
                        <div className="text-[11px] text-[#6e6e73] dark:text-[#a1a1a6]">
                          {t("oioiAccount.subFieldSpec")}
                        </div>
                        <div className="mt-1 font-mono text-sm font-semibold text-blue-600 dark:text-blue-400">
                          {formatSpecText(activeOrder)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[#6e6e73] dark:text-[#a1a1a6]">
                          {t("oioiAccount.subFieldAmount")}
                        </div>
                        <div className="mt-1 font-mono text-sm font-bold text-[#1d1d1f] dark:text-white">
                          ¥{activeOrder.amount}
                        </div>
                      </div>
                    </div>

                    {activeOrder.fulfillStatus !== "fulfilled" ? (
                      <div className="space-y-2.5 text-xs text-[#6e6e73] dark:text-[#a1a1a6]">
                        <div className="flex items-center gap-2 rounded-xl border border-black/[0.05] bg-black/[0.025] px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.04]">
                          {polling ? (
                            <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-500" />
                          ) : (
                            <Clock className="h-3.5 w-3.5 shrink-0 text-[#86868b]" />
                          )}
                          <span>
                            {polling
                              ? t("oioiAccount.subPollingText")
                              : pollExpired
                                ? t("oioiAccount.subPollTimeoutText")
                                : t("oioiAccount.subCheckNowText")}
                          </span>
                        </div>
                        {activeOrder.fulfillError ? (
                          <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
                            {activeOrder.fulfillError}（
                            {t("oioiAccount.subIdempotentTip")}）
                          </div>
                        ) : (
                          <p className="px-1 text-[11px] text-[#86868b]">
                            {t("oioiAccount.subIdempotentTip")}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
                        {t("oioiAccount.subDoneBanner")}
                        {activeOrder.subscriptionEndAt &&
                        activeOrder.subscriptionEndAt > 0
                          ? ` (${t("oioiAccount.expiresAtPrefix")}${formatUnixDate(activeOrder.subscriptionEndAt, uiLang, true)})`
                          : ""}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      {activeOrder.fulfillStatus !== "fulfilled" &&
                      activeOrder.paymentUrl ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="rounded-full"
                          onClick={() => void handleReopenPaymentUrl()}
                        >
                          <ExternalLink className="me-1.5 h-3.5 w-3.5" />
                          {t("oioiAccount.subReopenPay")}
                        </Button>
                      ) : null}
                      {activeOrder.fulfillStatus !== "fulfilled" ? (
                        <button
                          type="button"
                          disabled={checkingOrderNo === activeOrder.orderNo}
                          onClick={() =>
                            void handleCheckOrderNow(activeOrder.orderNo, false)
                          }
                          className="gold-recharge-btn inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 text-xs font-bold transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          <RefreshCw
                            className={cn(
                              "h-3.5 w-3.5",
                              checkingOrderNo === activeOrder.orderNo &&
                                "animate-spin",
                            )}
                          />
                          <span>
                            {activeOrder.payStatus === "paid"
                              ? t("oioiAccount.subRetryBind")
                              : t("oioiAccount.subCheckPaid")}
                          </span>
                        </button>
                      ) : null}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="rounded-full"
                        onClick={() => {
                          setActiveOrder(null);
                          setPolling(false);
                        }}
                      >
                        {t("oioiAccount.subBackToPlans")}
                      </Button>
                    </div>
                  </div>
                </div>
              ) : loadingPlans && !plansData ? (
                <div className="flex items-center justify-center py-14 text-sm text-[#6e6e73] dark:text-[#a1a1a6]">
                  <RefreshCw className="me-2 h-4 w-4 animate-spin text-amber-500" />
                  {t("oioiAccount.subLoadingPlans")}
                </div>
              ) : plansError ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive">
                  <span>{plansError}</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="rounded-full"
                    onClick={() => void loadPlans()}
                  >
                    {t("oioiAccount.subRetryBtn")}
                  </Button>
                </div>
              ) : (
                <div className="space-y-3">
                  {plansData && !plansData.paymentAvailable ? (
                    <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-700 dark:text-amber-300">
                      {plansData.paymentUnavailableReason ||
                        t("oioiAccount.subPayUnavailable")}
                    </div>
                  ) : null}

                  {/* Dynamic Category Capsule Switcher */}
                  {sortedCategories.length > 0 ? (
                    <div className="flex items-center justify-center">
                      <div
                        role="tablist"
                        aria-label={t("oioiAccount.subCategoryTabList")}
                        className="inline-flex max-w-full flex-wrap items-center justify-center gap-1 rounded-full border border-black/[0.08] bg-white p-1 shadow-[0_6px_18px_-8px_rgba(15,23,42,0.14)] dark:border-white/[0.12] dark:bg-[#1e1e24]"
                      >
                        {sortedCategories.map((cat) => {
                          const isSelected = selectedCategoryId === cat.id;
                          const badgeText = cat.badge.trim();
                          const useGoldBadge =
                            badgeText.length > 0 &&
                            isGoldCategoryBadge(cat, badgeCategories);

                          return (
                            <button
                              key={cat.id}
                              type="button"
                              role="tab"
                              aria-selected={isSelected}
                              onClick={() => setSelectedCategoryId(cat.id)}
                              className={cn(
                                "inline-flex cursor-pointer items-center gap-1.5 rounded-full py-1.5 text-xs transition-all",
                                badgeText ? "px-4" : "px-5",
                                isSelected
                                  ? "bg-[#1d1d1f] font-semibold text-white shadow-sm dark:bg-white dark:text-[#1d1d1f]"
                                  : "font-medium text-[#6e6e73] hover:text-[#1d1d1f] dark:text-[#a1a1a6] dark:hover:text-white",
                              )}
                            >
                              <span>{cat.name}</span>
                              {badgeText ? (
                                <span
                                  className={cn(
                                    "rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none",
                                    useGoldBadge
                                      ? "bg-gradient-to-r from-[#fbe094] to-[#efc04e] text-[#422605]"
                                      : "bg-emerald-500 text-white",
                                  )}
                                >
                                  {badgeText}
                                </span>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {!plansData || visiblePlans.length === 0 ? (
                    <div className="rounded-[22px] border border-dashed border-black/15 py-12 text-center text-sm text-[#6e6e73] dark:border-white/15 dark:text-[#a1a1a6]">
                      {t("oioiAccount.subEmptyPlans")}
                    </div>
                  ) : (
                    <div className={resolveGridClass(visiblePlans.length)}>
                      {visiblePlans.map((plan, index) => {
                        const tier = resolvePlanTierStyle(
                          plan,
                          index,
                          visiblePlans.length,
                          hasExplicitBlackGold,
                        );
                        const isBlackGold = tier === "blackgold";
                        const isDiamond = tier === "diamond";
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
                        const {
                          hasWeeklyLimit,
                          weeklyQuotaUsd,
                          displayTotalUsd,
                        } = resolvePlanQuotaDisplay(plan);
                        const totalUsdValue =
                          displayTotalUsd > 0 ? displayTotalUsd : plan.quotaUsd;
                        const totalQuotaText =
                          totalUsdValue > 0
                            ? formatShortQuotaUsd(totalUsdValue)
                            : plan.unlimitedQuota
                              ? t("oioiAccount.subSpecUnlimited")
                              : formatShortQuotaUsd(plan.quotaUsd);
                        const unitCostPrice = computeUnitCost(plan);
                        const isOwned =
                          (plan.newapiPlanId > 0 &&
                            ownedIdentifiers.planIds.has(plan.newapiPlanId)) ||
                          ownedIdentifiers.planTitles.has(plan.name.trim());
                        const { lead: descLead, body: descBody } =
                          splitPlanDescription(plan.description || "");

                        const cardClass = isBlackGold
                          ? "sub-card-blackgold text-white"
                          : isDiamond
                            ? "sub-card-diamond text-[#1d1d1f] dark:text-white"
                            : "sub-card-standard text-[#1d1d1f] dark:text-white";
                        const tagClass = isBlackGold
                          ? "bg-gradient-to-r from-[#fbe094] to-[#e5b23c] text-[#331d04] font-bold shadow-xs"
                          : isDiamond
                            ? "border border-blue-400/30 bg-blue-500/12 font-semibold text-blue-700 dark:text-blue-300"
                            : "bg-black/[0.05] font-medium text-[#515154] dark:bg-white/10 dark:text-[#d2d2d7]";
                        const specBoxClass = isBlackGold
                          ? "border border-amber-300/15 bg-white/[0.06]"
                          : isDiamond
                            ? "border border-blue-500/15 bg-white/75 dark:bg-white/[0.06]"
                            : "border border-black/[0.04] bg-black/[0.03] dark:border-white/[0.06] dark:bg-white/[0.04]";
                        const ctaClass = isBlackGold
                          ? "gold-recharge-btn"
                          : isDiamond
                            ? "bg-[#1d1d1f] text-white shadow-md hover:bg-[#2c2c2e] dark:bg-white dark:text-[#1d1d1f] dark:hover:bg-white/90"
                            : "border border-black/[0.1] bg-white/90 text-[#1d1d1f] hover:bg-[#1d1d1f] hover:text-white dark:border-white/[0.14] dark:bg-white/10 dark:text-white dark:hover:bg-white dark:hover:text-[#1d1d1f]";

                        return (
                          <div
                            key={plan.id}
                            data-plan-tier={tier}
                            className={cn(
                              "flex flex-col justify-between gap-4 rounded-[22px] p-5 transition-all duration-200 hover:-translate-y-1",
                              cardClass,
                            )}
                          >
                            <div className="space-y-4">
                              {/* Top Row: Name + Owned Badge + Unit Cost + Tier Badge */}
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex items-center gap-1.5 whitespace-nowrap">
                                    <h4
                                      className={cn(
                                        "truncate text-[15px] font-bold tracking-[-0.01em]",
                                        isBlackGold && "text-[#fef6de]",
                                      )}
                                    >
                                      {plan.name}
                                    </h4>
                                    {isOwned ? (
                                      <span
                                        className={cn(
                                          "shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold",
                                          isBlackGold
                                            ? "bg-white/15 text-amber-200"
                                            : "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
                                        )}
                                      >
                                        {t("oioiAccount.subOwnedBadge")}
                                      </span>
                                    ) : null}
                                  </div>
                                  {unitCostPrice ? (
                                    <div
                                      className={cn(
                                        "whitespace-nowrap font-mono text-[11px]",
                                        isBlackGold
                                          ? "text-amber-300/80"
                                          : "text-[#86868b]",
                                      )}
                                    >
                                      {t("oioiAccount.subUnitCostLabel", {
                                        price: unitCostPrice,
                                      })}
                                    </div>
                                  ) : null}
                                </div>
                                {plan.badge ? (
                                  <span
                                    className={cn(
                                      "shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px]",
                                      tagClass,
                                    )}
                                  >
                                    {plan.badge}
                                  </span>
                                ) : null}
                              </div>

                              {/* Price Display */}
                              <div className="flex items-baseline gap-1 whitespace-nowrap">
                                <span
                                  className={cn(
                                    "text-sm font-semibold",
                                    isBlackGold
                                      ? "text-[#f3ca65]"
                                      : "text-[#515154] dark:text-[#a1a1a6]",
                                  )}
                                >
                                  ¥
                                </span>
                                <span
                                  className={cn(
                                    "font-mono text-[28px] font-bold tracking-tight tabular-nums xl:text-3xl",
                                    isBlackGold && "text-white",
                                  )}
                                >
                                  {plan.amount}
                                </span>
                                <span
                                  className={cn(
                                    "text-xs",
                                    isBlackGold
                                      ? "text-white/55"
                                      : "text-[#86868b]",
                                  )}
                                >
                                  / {durationLabel}
                                </span>
                              </div>

                              {/* Structured Quota Spec Box */}
                              <div
                                className={cn(
                                  "space-y-2 rounded-2xl px-3.5 py-3 text-xs",
                                  specBoxClass,
                                )}
                              >
                                <div className="flex min-h-[20px] items-center justify-between gap-2">
                                  <span
                                    className={cn(
                                      "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap",
                                      isBlackGold
                                        ? "text-white/75"
                                        : "text-[#515154] dark:text-[#c7c7cc]",
                                    )}
                                  >
                                    <Check
                                      className={cn(
                                        "h-3.5 w-3.5 shrink-0",
                                        isBlackGold
                                          ? "text-[#f5c249]"
                                          : "text-emerald-500",
                                      )}
                                    />
                                    <span>
                                      {t("oioiAccount.subSpecTotalQuota")}
                                    </span>
                                  </span>
                                  <span
                                    className={cn(
                                      "shrink-0 whitespace-nowrap font-mono font-bold tabular-nums",
                                      isBlackGold
                                        ? "text-[#fbe094]"
                                        : "text-[#1d1d1f] dark:text-white",
                                    )}
                                  >
                                    {totalQuotaText}
                                  </span>
                                </div>

                                <div
                                  className={cn(
                                    "flex min-h-[20px] items-center justify-between gap-2 border-t pt-2",
                                    isBlackGold
                                      ? "border-white/10"
                                      : "border-black/[0.05] dark:border-white/[0.07]",
                                  )}
                                >
                                  <span
                                    className={cn(
                                      "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap",
                                      hasWeeklyLimit
                                        ? isBlackGold
                                          ? "text-white/75"
                                          : "text-[#515154] dark:text-[#c7c7cc]"
                                        : isBlackGold
                                          ? "text-white/60"
                                          : "text-[#86868b]",
                                    )}
                                  >
                                    <Clock
                                      className={cn(
                                        "h-3.5 w-3.5 shrink-0",
                                        hasWeeklyLimit
                                          ? isBlackGold
                                            ? "text-amber-300"
                                            : "text-blue-500"
                                          : "opacity-70",
                                      )}
                                    />
                                    <span>
                                      {hasWeeklyLimit
                                        ? t(
                                            "oioiAccount.subSpecWeeklyQuotaRefresh",
                                          )
                                        : t("oioiAccount.subSpecWeeklyQuota")}
                                    </span>
                                  </span>
                                  <span
                                    className={cn(
                                      "shrink-0 whitespace-nowrap",
                                      hasWeeklyLimit
                                        ? cn(
                                            "font-mono font-semibold tabular-nums",
                                            isBlackGold
                                              ? "text-white"
                                              : "text-[#1d1d1f] dark:text-white",
                                          )
                                        : cn(
                                            "font-medium",
                                            isBlackGold
                                              ? "text-white/75"
                                              : "text-[#515154] dark:text-[#d2d2d7]",
                                          ),
                                    )}
                                  >
                                    {hasWeeklyLimit
                                      ? formatShortQuotaUsd(weeklyQuotaUsd)
                                      : t("oioiAccount.subSpecNoWeeklyLimit")}
                                  </span>
                                </div>

                                {plan.upgradeGroup ? (
                                  <div
                                    className={cn(
                                      "border-t pt-2 text-[11px]",
                                      isBlackGold
                                        ? "border-white/10 text-amber-200/85"
                                        : "border-black/[0.05] text-[#6e6e73] dark:border-white/[0.07] dark:text-[#a1a1a6]",
                                    )}
                                  >
                                    {t("oioiAccount.subGroupUpgradeLabel", {
                                      group: plan.upgradeGroup,
                                    })}
                                  </div>
                                ) : null}

                                {plan.maxPurchasePerUser &&
                                plan.maxPurchasePerUser > 0 ? (
                                  <div
                                    className={cn(
                                      "border-t pt-2 text-[11px]",
                                      isBlackGold
                                        ? "border-white/10 text-amber-200/85"
                                        : "border-black/[0.05] text-amber-700 dark:border-white/[0.07] dark:text-amber-300",
                                    )}
                                  >
                                    {t("oioiAccount.subPurchaseLimitLabel", {
                                      count: plan.maxPurchasePerUser,
                                    })}
                                  </div>
                                ) : null}
                              </div>

                              {/* Plan Description */}
                              {descLead || descBody ? (
                                <div className="space-y-1.5">
                                  {descLead ? (
                                    <div
                                      className={cn(
                                        "text-xs font-semibold",
                                        isBlackGold
                                          ? "text-[#f7d57c]"
                                          : "text-[#1d1d1f] dark:text-[#f5f5f7]",
                                      )}
                                    >
                                      {descLead}
                                    </div>
                                  ) : null}
                                  {descBody ? (
                                    <p
                                      className={cn(
                                        "text-[11.5px] leading-relaxed",
                                        isBlackGold
                                          ? "text-white/65"
                                          : "text-[#6e6e73] dark:text-[#a1a1a6]",
                                      )}
                                    >
                                      {descBody}
                                    </p>
                                  ) : null}
                                </div>
                              ) : null}
                            </div>

                            {/* Subscribe CTA */}
                            <button
                              type="button"
                              disabled={disabled}
                              onClick={() => void handleBuyPlan(plan)}
                              className={cn(
                                "inline-flex h-11 w-full cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl text-xs font-bold tracking-wide transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-55",
                                ctaClass,
                              )}
                            >
                              {busy ? (
                                <>
                                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                                  <span>
                                    {t("oioiAccount.subCreatingOrder")}
                                  </span>
                                </>
                              ) : (
                                <>
                                  <span>
                                    {t("oioiAccount.subBuyButton", {
                                      amount: plan.amount,
                                    })}
                                  </span>
                                  <ArrowRight className="h-3.5 w-3.5 opacity-80" />
                                </>
                              )}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Multi-Plan Coexistence & Auto-Failover Notice */}
                  <div className="flex items-start gap-2.5 rounded-2xl border border-emerald-200/70 bg-emerald-50/65 px-4 py-2.5 text-xs dark:border-emerald-500/20 dark:bg-emerald-500/[0.08] sm:items-center">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 sm:mt-0">
                      <Layers className="h-3.5 w-3.5" />
                    </span>
                    <p className="leading-relaxed text-[#3f5248] dark:text-emerald-100/85">
                      <span className="font-semibold text-emerald-800 dark:text-emerald-300">
                        {t("oioiAccount.subCoexistNoticeLead")}
                      </span>
                      {t("oioiAccount.subCoexistNoticeBody")}
                    </p>
                  </div>
                </div>
              )
            ) : loadingOrders && orders.length === 0 ? (
              <div className="flex items-center justify-center py-14 text-sm text-[#6e6e73] dark:text-[#a1a1a6]">
                <RefreshCw className="me-2 h-4 w-4 animate-spin text-amber-500" />
                {t("oioiAccount.subLoadingOrders")}
              </div>
            ) : orders.length === 0 ? (
              <div className="rounded-[22px] border border-dashed border-black/15 py-12 text-center text-sm text-[#6e6e73] dark:border-white/15 dark:text-[#a1a1a6]">
                {t("oioiAccount.subEmptyOrders")}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  <span className="text-xs font-medium text-[#6e6e73] dark:text-[#a1a1a6]">
                    {t("oioiAccount.subOrdersCountPrefix", {
                      count: orders.length,
                    })}
                  </span>
                  <span className="text-[11px] text-[#86868b]">
                    {t("oioiAccount.subOrdersInvoiceTip")}
                  </span>
                </div>

                <div className="apple-inner-card divide-y divide-black/[0.05] overflow-hidden rounded-[20px] dark:divide-white/[0.06]">
                  {orders.map((ord) => (
                    <div
                      key={ord.orderNo}
                      className="flex flex-col justify-between gap-2.5 px-4 py-3.5 transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.03] sm:flex-row sm:items-center sm:px-5"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[#1d1d1f] dark:text-white">
                            {ord.planName}
                          </span>
                          <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
                            {formatSpecText(ord)}
                          </span>
                          {renderOrderBadge(ord)}
                        </div>
                        <div className="truncate font-mono text-[11px] text-[#86868b]">
                          {ord.orderNo} ·{" "}
                          {formatDate(ord.createdAt, dateLocale)}
                          {ord.subscriptionEndAt && ord.subscriptionEndAt > 0
                            ? ` · ${t("oioiAccount.expiresAtPrefix")}${formatUnixDate(ord.subscriptionEndAt, uiLang, true)}`
                            : ""}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-3">
                        <span className="font-mono text-sm font-bold text-[#1d1d1f] dark:text-white">
                          ¥{ord.amount}
                        </span>
                        {ord.fulfillStatus !== "fulfilled" ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="rounded-full"
                            disabled={checkingOrderNo === ord.orderNo}
                            onClick={() =>
                              void handleCheckOrderNow(ord.orderNo, true)
                            }
                          >
                            <RefreshCw
                              className={cn(
                                "me-1 h-3 w-3",
                                checkingOrderNo === ord.orderNo &&
                                  "animate-spin",
                              )}
                            />
                            {t("oioiAccount.subCheckNowBtn")}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Footer Bar */}
          <div
            data-testid="topup-dialog-footer"
            className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-black/[0.06] bg-white/35 px-5 py-3 dark:border-white/[0.08] dark:bg-white/[0.02] sm:px-7"
          >
            {/* Invoice Notice Bar */}
            <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200/70 bg-amber-50/75 px-3.5 py-2 text-xs dark:border-amber-500/20 dark:bg-amber-500/[0.08]">
              <div className="flex min-w-0 items-center gap-2 text-[#6b5328] dark:text-amber-200/90">
                <AlertCircle className="h-4 w-4 shrink-0 text-amber-500" />
                <span className="leading-snug">
                  {t("oioiAccount.subPaymentNotice")}
                </span>
              </div>
              {onOpenInvoiceTicket ? (
                <button
                  type="button"
                  onClick={onOpenInvoiceTicket}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-amber-300/60 bg-white/85 px-2.5 py-1 text-[11px] font-semibold text-amber-800 transition-all hover:bg-white dark:border-amber-400/25 dark:bg-white/10 dark:text-amber-200 dark:hover:bg-white/15"
                >
                  <span>{t("oioiAccount.subOpenInvoiceTicket")}</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              ) : null}
            </div>

            <button
              type="button"
              onClick={handleInviteClick}
              title={t("oioiAccount.subInviteTooltip")}
              className="group inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-full border border-amber-400/45 bg-gradient-to-r from-[#26252b] via-[#151519] to-[#0a0a0d] px-4 py-2 text-xs font-semibold text-[#fef6de] shadow-[0_10px_22px_-8px_rgba(9,9,11,0.58),0_3px_12px_-4px_rgba(234,179,8,0.28),inset_0_1px_0_rgba(253,230,138,0.28)] transition-all duration-200 hover:-translate-y-0.5 hover:border-amber-300/75 hover:shadow-[0_14px_26px_-8px_rgba(9,9,11,0.68),0_5px_16px_-4px_rgba(234,179,8,0.42),inset_0_1px_0_rgba(254,243,199,0.4)] active:translate-y-0 active:scale-[0.98]"
            >
              <Gift className="h-3.5 w-3.5 shrink-0 text-[#f7d57c] transition-transform group-hover:scale-110" />
              <span>{t("oioiAccount.subInviteButton")}</span>
              <span className="rounded-full bg-gradient-to-r from-[#fbe094] to-[#e5b23c] px-1.5 py-0.5 text-[10px] font-bold leading-none text-[#331d04] shadow-sm">
                {t("oioiAccount.subInviteBadge")}
              </span>
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {!onOpenInvite ? (
        <OiOiInviteDialog
          open={internalInviteOpen}
          onOpenChange={setInternalInviteOpen}
          onApplyRebate={
            onOpenInvoiceTicket
              ? () => {
                  setInternalInviteOpen(false);
                  onOpenInvoiceTicket();
                }
              : undefined
          }
        />
      ) : null}
    </>
  );
}
