import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";

export const API_KEY_NOTICE_COUNTDOWN_SECONDS = 5;

export type ApiKeyNoticeActionType = "reveal" | "copy" | "embed";

export interface OiOiApiKeyNoticeDialogProps {
  open: boolean;
  actionType: ApiKeyNoticeActionType | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

export function OiOiApiKeyNoticeDialog({
  open,
  actionType,
  onOpenChange,
  onConfirm,
}: OiOiApiKeyNoticeDialogProps) {
  const { t } = useTranslation();
  const [remainingSeconds, setRemainingSeconds] = useState(
    API_KEY_NOTICE_COUNTDOWN_SECONDS,
  );

  useEffect(() => {
    setRemainingSeconds(API_KEY_NOTICE_COUNTDOWN_SECONDS);
    if (!open) {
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
  }, [open]);

  const hintKey =
    actionType === "copy"
      ? "oioiApi.noticeHintCopy"
      : actionType === "embed"
        ? "oioiApi.noticeHintEmbed"
        : "oioiApi.noticeHintReveal";

  const handleConfirm = () => {
    if (remainingSeconds > 0) return;
    onConfirm();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        zIndex="top"
        data-testid="api-key-notice-dialog"
        className="flex w-[calc(100%-24px)] max-w-md flex-col gap-0 overflow-hidden rounded-[24px] border border-amber-200/80 bg-white p-0 shadow-2xl dark:border-amber-400/25 dark:bg-[#1a1f2c] [&>button]:hidden"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-amber-200/70 bg-amber-50/85 px-5 py-4 dark:border-amber-400/20 dark:bg-amber-500/10">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl border border-amber-300/70 bg-amber-100 text-amber-600 dark:border-amber-400/30 dark:bg-amber-500/20 dark:text-amber-300">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <DialogTitle className="truncate text-sm font-extrabold text-[#111827] dark:text-white sm:text-base">
                {t("oioiApi.noticeTitle")}
              </DialogTitle>
              <DialogDescription className="mt-0.5 truncate text-[11px] text-amber-800/80 dark:text-amber-200/80">
                {t(hintKey, { seconds: API_KEY_NOTICE_COUNTDOWN_SECONDS })}
              </DialogDescription>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label={t("common.close")}
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-black/[0.06] dark:text-gray-300 dark:hover:bg-white/10"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Body — flex-auto + min-h-0 避免 WebKit h-fit 压扁 */}
        <div className="min-h-0 flex-auto overflow-y-auto p-5 text-xs leading-relaxed text-[#374151] dark:text-gray-200">
          <div className="space-y-2.5 rounded-2xl border border-black/[0.06] bg-[#f8f9fc] p-3.5 dark:border-white/[0.08] dark:bg-[#131722]">
            <p className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
              <span>
                <strong className="text-[#111827] dark:text-white">
                  {t("oioiApi.noticeRule1Lead")}
                </strong>
                {t("oioiApi.noticeRule1Body")}
                <strong className="text-rose-600 dark:text-rose-400">
                  {t("oioiApi.noticeRule1Highlight")}
                </strong>
                {t("oioiApi.noticeRule1Tail")}
              </span>
            </p>
            <p className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
              <span>
                <strong className="text-[#111827] dark:text-white">
                  {t("oioiApi.noticeRule2Lead")}
                </strong>
                {t("oioiApi.noticeRule2Body")}
              </span>
            </p>
            <p className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
              <span>
                <strong className="text-[#111827] dark:text-white">
                  {t("oioiApi.noticeRule3Lead")}
                </strong>
                {t("oioiApi.noticeRule3Body")}
              </span>
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-black/[0.06] bg-[#f7f8fb] px-5 py-3.5 dark:border-white/[0.08] dark:bg-[#131722]">
          <button
            type="button"
            data-testid="api-key-notice-cancel-btn"
            onClick={() => onOpenChange(false)}
            className="cursor-pointer rounded-xl bg-black/[0.05] px-4 py-2 text-xs font-semibold text-[#52525b] transition-colors hover:bg-black/10 dark:bg-white/10 dark:text-gray-300 dark:hover:bg-white/15"
          >
            {t("oioiApi.noticeCancelBtn")}
          </button>
          <button
            type="button"
            data-testid="api-key-notice-confirm-btn"
            disabled={remainingSeconds > 0}
            onClick={handleConfirm}
            className="min-w-[116px] cursor-pointer rounded-xl bg-[#141417] px-5 py-2 text-xs font-extrabold text-white shadow-sm tabular-nums transition-all hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-white dark:text-[#141417]"
          >
            {remainingSeconds > 0
              ? t("oioiApi.noticeCountdownBtn", { seconds: remainingSeconds })
              : t("oioiApi.noticeConfirmBtn")}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
