import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  CheckCircle2,
  History,
  KeyRound,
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
import { Input } from "@/components/ui/input";
import { toast } from "@/lib/toast";
import { launchCelebrationFireworks } from "@/utils/celebrationFireworks";
import { sanitizeUpstreamBrandingText } from "@/utils/errorUtils";
import {
  oioiAccountApi,
  type OiOiBalanceSummary,
  type OiOiRedeemCodeView,
  type OiOiRedemptionHistoryItem,
  type OiOiSubscriptionSummary,
} from "@/lib/api/oioiAccount";
import {
  formatShortQuotaUsd,
  formatSubscriptionDuration,
  formatUnixDate,
  resolveUiLang,
} from "@/components/oioi/subscriptionFormat";

export interface OiOiRedeemDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subscription?: OiOiSubscriptionSummary | null;
  onSubscriptionUpdated?: (
    subscription?: OiOiSubscriptionSummary | null,
    balance?: OiOiBalanceSummary | null,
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

function formatDateTime(
  iso: string | null | undefined,
  locale: string,
): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function OiOiRedeemDialog({
  open,
  onOpenChange,
  subscription,
  onSubscriptionUpdated,
}: OiOiRedeemDialogProps) {
  const { t, i18n } = useTranslation();
  const uiLang = resolveUiLang(i18n.language);
  const dateLocale = uiLang === "en" ? "en-US" : "zh-CN";

  const [tab, setTab] = useState<"redeem" | "history">("redeem");
  const [codeInput, setCodeInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [redeemResult, setRedeemResult] = useState<OiOiRedeemCodeView | null>(
    null,
  );

  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyItems, setHistoryItems] = useState<OiOiRedemptionHistoryItem[]>(
    [],
  );
  const historyLoadedRef = useRef(false);
  const historyFetchingRef = useRef(false);

  const loadHistory = useCallback(async () => {
    if (historyFetchingRef.current) return;
    historyFetchingRef.current = true;
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const items = await oioiAccountApi.listRedemptions();
      setHistoryItems(items);
      historyLoadedRef.current = true;
    } catch (err) {
      setHistoryError(errMsg(err, t("oioiAccount.redeemHistoryLoadFailed")));
    } finally {
      historyFetchingRef.current = false;
      setHistoryLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (!open) {
      setSubmitError(null);
      return;
    }
    if (tab === "history" && !historyLoadedRef.current) {
      void loadHistory();
    }
  }, [open, tab, loadHistory]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = codeInput.trim();
    if (!trimmed || submitting) return;

    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await oioiAccountApi.redeemCode(trimmed);
      setCodeInput("");
      setRedeemResult(res);
      historyLoadedRef.current = false;
      launchCelebrationFireworks("new_plan");
      onSubscriptionUpdated?.(res.subscription, res.balance);
      toast.success(
        t("oioiAccount.redeemSuccessToast", {
          plan:
            res.redemption.planName ||
            t("oioiAccount.activeSubscriptionFallback"),
        }),
      );
    } catch (err) {
      const msg = errMsg(err, t("oioiAccount.redeemFailed"));
      setSubmitError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const renderStatusBadge = (status: string) => {
    switch (status) {
      case "redeemed":
        return (
          <Badge
            variant="outline"
            className="border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
          >
            {t("oioiAccount.redeemStatusRedeemed")}
          </Badge>
        );
      case "redeeming":
        return (
          <Badge variant="secondary">
            {t("oioiAccount.redeemStatusRedeeming")}
          </Badge>
        );
      case "fulfill_failed":
        return (
          <Badge variant="destructive">
            {t("oioiAccount.redeemStatusFailed")}
          </Badge>
        );
      case "voided":
        return (
          <Badge variant="outline">{t("oioiAccount.redeemStatusVoided")}</Badge>
        );
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  const formatQuotaAndDuration = (item: {
    planType?: string;
    quotaUsd: number;
    unlimitedQuota: boolean;
    durationUnit?: string;
    durationValue?: number;
    customSeconds?: number;
  }) => {
    const quotaText = item.unlimitedQuota
      ? t("oioiAccount.unlimitedQuota")
      : formatShortQuotaUsd(item.quotaUsd);
    if (item.durationUnit) {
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

  const activePlanBadge = subscription?.hasActive
    ? subscription.primaryPlanTitle ||
      t("oioiAccount.activeSubscriptionFallback")
    : "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-xl">
        <DialogHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <DialogTitle className="flex flex-wrap items-center gap-2">
                <KeyRound className="h-4 w-4 text-amber-500" />
                <span>{t("oioiAccount.redeemDialogTitle")}</span>
                {activePlanBadge ? (
                  <Badge
                    variant="secondary"
                    className="rounded-full text-[11px] font-normal"
                  >
                    {activePlanBadge}
                  </Badge>
                ) : null}
              </DialogTitle>
              <DialogDescription className="mt-1">
                {t("oioiAccount.redeemDialogDesc")}
              </DialogDescription>
            </div>

            <div className="flex shrink-0 items-center gap-1 rounded-lg border border-border bg-subtle/50 p-0.5">
              <button
                type="button"
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  tab === "redeem"
                    ? "bg-surface text-fg-1 shadow-sm"
                    : "text-fg-2 hover:text-fg-1"
                }`}
                onClick={() => setTab("redeem")}
              >
                <KeyRound className="me-1 inline h-3.5 w-3.5" />
                {t("oioiAccount.redeemTabRedeem")}
              </button>
              <button
                type="button"
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  tab === "history"
                    ? "bg-surface text-fg-1 shadow-sm"
                    : "text-fg-2 hover:text-fg-1"
                }`}
                onClick={() => setTab("history")}
              >
                <History className="me-1 inline h-3.5 w-3.5" />
                {t("oioiAccount.redeemTabHistory")}
              </button>
            </div>
          </div>
        </DialogHeader>

        {/* flex-auto + min-h-0 防止 WebKit 下弹窗高度被压扁 */}
        <div className="min-h-0 flex-auto overflow-y-auto px-6 py-2">
          {tab === "redeem" ? (
            <div className="space-y-4">
              <form
                onSubmit={(e) => void handleSubmit(e)}
                className="space-y-3"
              >
                <div className="space-y-1.5">
                  <label
                    htmlFor="oioi-redeem-code-input"
                    className="block text-xs font-medium text-fg-2"
                  >
                    {t("oioiAccount.redeemInputLabel")}
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Input
                      id="oioi-redeem-code-input"
                      value={codeInput}
                      onChange={(e) => {
                        setCodeInput(e.target.value);
                        if (submitError) setSubmitError(null);
                      }}
                      placeholder={t("oioiAccount.redeemInputPlaceholder")}
                      autoComplete="off"
                      spellCheck={false}
                      disabled={submitting}
                      className="h-10 flex-1 font-mono text-sm tracking-wide"
                    />
                    <Button
                      type="submit"
                      disabled={!codeInput.trim() || submitting}
                      className="h-10 shrink-0 rounded-full px-5"
                    >
                      {submitting ? (
                        <>
                          <RefreshCw className="me-1.5 h-3.5 w-3.5 animate-spin" />
                          {t("oioiAccount.redeemSubmitting")}
                        </>
                      ) : (
                        t("oioiAccount.redeemSubmitButton")
                      )}
                    </Button>
                  </div>
                  <p className="text-[11px] text-fg-2">
                    {t("oioiAccount.redeemInputHint")}
                  </p>
                </div>

                {submitError ? (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span className="min-w-0 break-words">{submitError}</span>
                  </div>
                ) : null}
              </form>

              {redeemResult ? (
                <div className="space-y-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.06] p-4 dark:bg-emerald-500/[0.08]">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="h-4.5 w-4.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span className="text-sm font-semibold text-fg-1">
                        {t("oioiAccount.redeemSuccessTitle")}
                      </span>
                    </div>
                    {renderStatusBadge(redeemResult.redemption.status)}
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-border/80 bg-surface p-3 text-xs sm:grid-cols-2">
                    <div>
                      <div className="text-[11px] text-fg-2">
                        {t("oioiAccount.redeemResultPlan")}
                      </div>
                      <div className="mt-0.5 font-medium text-fg-1">
                        {redeemResult.redemption.planName ||
                          t("oioiAccount.activeSubscriptionFallback")}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-fg-2">
                        {t("oioiAccount.redeemResultCode")}
                      </div>
                      <div className="mt-0.5 font-mono text-fg-1">
                        {redeemResult.redemption.codeMasked}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-fg-2">
                        {t("oioiAccount.redeemResultQuota")}
                      </div>
                      <div className="mt-0.5 font-medium text-primary">
                        {formatQuotaAndDuration(redeemResult.redemption)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-fg-2">
                        {t("oioiAccount.redeemResultExpiry")}
                      </div>
                      <div className="mt-0.5 font-mono text-fg-1">
                        {redeemResult.redemption.subscriptionEndAt > 0
                          ? formatUnixDate(
                              redeemResult.redemption.subscriptionEndAt,
                              uiLang,
                              true,
                            )
                          : t("oioiAccount.redeemNoExpiry")}
                      </div>
                    </div>
                  </div>

                  {redeemResult.stateSyncPartial ? (
                    <div className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{t("oioiAccount.redeemPartialSyncNotice")}</span>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-fg-2">
                  {t("oioiAccount.redeemHistorySubtitle")}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={historyLoading}
                  onClick={() => void loadHistory()}
                >
                  <RefreshCw
                    className={`me-1.5 h-3.5 w-3.5 ${
                      historyLoading ? "animate-spin" : ""
                    }`}
                  />
                  {t("oioiAccount.redeemHistoryRefresh")}
                </Button>
              </div>

              {historyLoading && historyItems.length === 0 ? (
                <div className="flex items-center justify-center py-10 text-sm text-fg-2">
                  <RefreshCw className="me-2 h-4 w-4 animate-spin" />
                  {t("oioiAccount.redeemHistoryLoading")}
                </div>
              ) : historyError ? (
                <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive">
                  {historyError}
                </div>
              ) : historyItems.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border py-10 text-center text-sm text-fg-2">
                  {t("oioiAccount.redeemHistoryEmpty")}
                </div>
              ) : (
                <div className="space-y-2">
                  {historyItems.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border border-border bg-subtle/30 px-3.5 py-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-fg-1">
                            {item.planName ||
                              t("oioiAccount.activeSubscriptionFallback")}
                          </span>
                          <span className="font-mono text-xs text-fg-2">
                            {item.codeMasked}
                          </span>
                          <span className="text-xs font-semibold text-primary">
                            {formatQuotaAndDuration(item)}
                          </span>
                        </div>
                        {renderStatusBadge(item.status)}
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-fg-2">
                        <span>
                          {t("oioiAccount.redeemedAtPrefix")}
                          {formatDateTime(item.redeemedAt, dateLocale)}
                        </span>
                        {item.subscriptionEndAt > 0 ? (
                          <span>
                            · {t("oioiAccount.expiresAtPrefix")}
                            {formatUnixDate(
                              item.subscriptionEndAt,
                              uiLang,
                              true,
                            )}
                          </span>
                        ) : null}
                      </div>

                      {item.status === "fulfill_failed" && item.fulfillError ? (
                        <div className="mt-2 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
                          {item.fulfillError}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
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
