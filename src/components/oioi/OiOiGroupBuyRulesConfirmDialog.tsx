import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import type { OiOiCodexPlan } from "@/lib/api/oioiAccount";

export const GROUP_BUY_RULES_CONFIRM_SECONDS = 5;

export interface OiOiGroupBuyRulesConfirmDialogProps {
  open: boolean;
  plan: OiOiCodexPlan | null;
  submitting?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (plan: OiOiCodexPlan) => void;
}

function formatFeePercent(bps?: number): string {
  const effective = typeof bps === "number" && bps > 0 ? bps : 500;
  return (effective / 100).toFixed(effective % 100 === 0 ? 0 : 1);
}

function formatGroupAmount(plan: OiOiCodexPlan): string {
  return (
    plan.groupBuyAmount?.trim() ||
    ((plan.groupBuyAmountFen ?? 0) / 100).toFixed(2)
  );
}

export function OiOiGroupBuyRulesConfirmDialog({
  open,
  plan,
  submitting = false,
  onOpenChange,
  onConfirm,
}: OiOiGroupBuyRulesConfirmDialogProps) {
  const { t } = useTranslation();
  const [remainingSeconds, setRemainingSeconds] = useState(
    GROUP_BUY_RULES_CONFIRM_SECONDS,
  );

  useEffect(() => {
    setRemainingSeconds(GROUP_BUY_RULES_CONFIRM_SECONDS);
    if (!open || !plan) {
      return;
    }

    const timer = window.setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      window.clearInterval(timer);
    };
  }, [open, plan?.id]);

  const feePercent = formatFeePercent(plan?.groupBuyRefundFeeBps);
  const confirmDisabled = remainingSeconds > 0 || Boolean(submitting);

  const handleConfirm = () => {
    if (!plan || remainingSeconds > 0 || submitting) return;
    onConfirm(plan);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        zIndex="top"
        data-testid="group-buy-rules-confirm-dialog"
        className="apple-modal flex w-[calc(100%-24px)] max-w-[460px] flex-col gap-0 overflow-hidden rounded-[26px] border border-black/[0.08] p-0 shadow-2xl dark:border-white/[0.12] [&>button]:hidden"
      >
        {/* Header */}
        <div className="relative shrink-0 px-6 pb-3 pt-5">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label={t("common.close")}
            className="absolute right-4 top-4 inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-black/[0.05] text-[#6e6e73] transition-colors hover:bg-black/[0.1] hover:text-[#1d1d1f] dark:bg-white/10 dark:text-zinc-300 dark:hover:bg-white/20 dark:hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>

          <div className="mb-2.5 pr-8">
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-rose-500/25 bg-rose-500/10 px-2.5 py-1 text-[11px] font-semibold text-rose-700 dark:border-rose-400/30 dark:bg-rose-500/15 dark:text-rose-200">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {t("oioiAccount.groupRulesConfirmBadge")}
              </span>
            </span>
          </div>

          <DialogTitle className="pr-6 text-base font-extrabold leading-snug tracking-tight text-[#1d1d1f] dark:text-white sm:text-[17px]">
            {t("oioiAccount.groupRulesConfirmTitle")}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {t("oioiAccount.groupRulesConfirmRule1")}
          </DialogDescription>
        </div>

        {/* Body — flex-auto instead of flex-1 for WebKit h-fit dialogs */}
        <div className="min-h-0 flex-auto space-y-3 overflow-y-auto px-6 pb-4">
          {plan ? (
            <div className="rounded-2xl border border-black/[0.06] bg-black/[0.025] px-4 py-2.5 text-xs font-semibold text-[#1d1d1f] dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-white">
              {t("oioiAccount.groupRulesConfirmPlanSummary", {
                plan: plan.name,
                amount: formatGroupAmount(plan),
              })}
            </div>
          ) : null}

          <div className="rounded-2xl border border-rose-400/45 bg-gradient-to-br from-rose-50/90 via-amber-50/80 to-orange-50/75 px-4 py-3.5 dark:border-rose-400/30 dark:from-rose-500/12 dark:via-amber-500/10 dark:to-orange-500/10">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-300" />
              <div className="min-w-0 space-y-2 text-[13px] leading-relaxed">
                <p className="m-0 font-extrabold text-rose-700 dark:text-rose-200">
                  {t("oioiAccount.groupRulesConfirmRule1")}
                </p>
                <p className="m-0 font-semibold text-amber-900 dark:text-amber-100">
                  {t("oioiAccount.groupRulesConfirmRule2")}
                </p>
                <p className="m-0 font-semibold text-rose-800 dark:text-rose-200">
                  {t("oioiAccount.groupRulesConfirmRule3", { feePercent })}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-black/[0.06] bg-white/35 px-6 py-3.5 dark:border-white/[0.08] dark:bg-white/[0.02]">
          <Button
            type="button"
            variant="outline"
            data-testid="group-buy-rules-cancel-btn"
            className="rounded-full"
            onClick={() => onOpenChange(false)}
          >
            {t("oioiAccount.groupRulesConfirmCancelBtn")}
          </Button>
          <Button
            type="button"
            data-testid="group-buy-rules-confirm-btn"
            disabled={confirmDisabled}
            onClick={handleConfirm}
            className="rounded-full bg-gradient-to-r from-rose-500 to-orange-500 font-semibold text-white tabular-nums shadow-sm hover:opacity-95 disabled:opacity-55"
          >
            {remainingSeconds > 0
              ? t("oioiAccount.groupRulesConfirmCountdownBtn", {
                  seconds: remainingSeconds,
                })
              : t("oioiAccount.groupRulesConfirmReadyBtn")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
