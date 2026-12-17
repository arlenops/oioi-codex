import { AlertTriangle, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { IS_AGENT_EDITION } from "@/config/edition";

export interface OiOiLowBalanceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onViewNow: () => void;
}

export function OiOiLowBalanceDialog({
  open,
  onOpenChange,
  onViewNow,
}: OiOiLowBalanceDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="oioi-low-balance-dialog"
        // 非表单提醒弹窗，允许点击空白遮罩关闭，避免误操作或小窗下难以点中关闭按钮
        onInteractOutside={() => undefined}
        className="w-[calc(100vw-2rem)] max-w-[390px] rounded-[26px] border border-orange-200/80 bg-gradient-to-b from-[#fffaf5]/90 to-white/85 p-6 shadow-[0_28px_70px_-18px_rgba(234,88,12,0.22)] backdrop-blur-2xl dark:border-orange-500/30 dark:from-[#261f1a]/88 dark:to-[#18181c]/88 sm:p-7"
      >
        <button
          type="button"
          onClick={() => onOpenChange(false)}
          aria-label={t("oioiAccount.lowBalanceCloseAria")}
          className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full bg-orange-100/60 text-orange-700/70 transition-colors hover:bg-orange-100 hover:text-orange-900 dark:bg-white/10 dark:text-[#bbb] dark:hover:bg-white/15 dark:hover:text-white"
        >
          <X className="h-4 w-4" strokeWidth={2} />
        </button>

        <div className="flex flex-col items-center space-y-4 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-orange-200/80 bg-gradient-to-br from-amber-100 to-orange-100 text-orange-600 dark:border-orange-400/30 dark:from-orange-500/20 dark:to-rose-500/20 dark:text-orange-400">
            <AlertTriangle className="h-6 w-6" strokeWidth={2} />
          </div>

          <div className="space-y-2">
            <DialogTitle className="text-base font-bold text-[#1f2937] dark:text-white">
              {t("oioiAccount.lowBalanceDialogTitle")}
            </DialogTitle>
            <DialogDescription className="text-[13.5px] leading-relaxed text-[#57534e] dark:text-[#c7c2be]">
              {IS_AGENT_EDITION
                ? t("oioiAccount.lowBalanceDialogDescAgent")
                : t("oioiAccount.lowBalanceDialogDesc")}
            </DialogDescription>
          </div>

          <div className="flex w-full flex-col gap-2 pt-2">
            <button
              type="button"
              onClick={onViewNow}
              className="w-full rounded-full bg-gradient-to-r from-[#f97316] to-[#ef4444] py-2.5 text-sm font-semibold text-white shadow-md shadow-orange-500/25 transition-all hover:from-[#ea580c] hover:to-[#dc2626]"
            >
              {t("oioiAccount.lowBalanceViewNow")}
            </button>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="w-full rounded-full py-2 text-xs font-medium text-[#78716c] transition-colors hover:bg-orange-500/[0.06] hover:text-[#1f2937] dark:text-[#999] dark:hover:text-white"
            >
              {t("oioiAccount.lowBalanceLater")}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
