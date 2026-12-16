import { BookOpen, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { APP_DISPLAY_NAME, IS_AGENT_EDITION } from "@/config/edition";

export interface OiOiQuickGuideDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenModelConfig: () => void;
}

export function OiOiQuickGuideDialog({
  open,
  onOpenChange,
  onOpenModelConfig,
}: OiOiQuickGuideDialogProps) {
  const { t } = useTranslation();

  const steps = [
    {
      num: "1",
      title: t("oioiAccount.quickGuideStep1Title"),
      desc: IS_AGENT_EDITION
        ? t("oioiAccount.quickGuideStep1DescAgent")
        : t("oioiAccount.quickGuideStep1Desc"),
    },
    {
      num: "2",
      title: t("oioiAccount.quickGuideStep2Title"),
      desc: t("oioiAccount.quickGuideStep2Desc"),
    },
    {
      num: "3",
      title: t("oioiAccount.quickGuideStep3Title"),
      desc: t("oioiAccount.quickGuideStep3Desc"),
    },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="oioi-quick-guide-dialog"
        className="w-[calc(100vw-2rem)] max-w-[460px] gap-0 rounded-[24px] border border-black/[0.08] bg-white p-6 shadow-2xl dark:border-white/[0.12] dark:bg-[#161619]"
      >
        <DialogHeader className="flex-row items-center justify-between gap-3 space-y-0 p-0">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
              <BookOpen className="h-5 w-5" strokeWidth={2} />
            </div>
            <div className="min-w-0">
              <DialogTitle className="truncate text-base font-bold text-[#111111] dark:text-white">
                {t("oioiAccount.quickGuideTitle", { app: APP_DISPLAY_NAME })}
              </DialogTitle>
              <DialogDescription className="mt-0.5 text-xs text-[#777] dark:text-[#999]">
                {t("oioiAccount.quickGuideSubtitle")}
              </DialogDescription>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label={t("oioiAccount.quickGuideCloseAria")}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#f4f4f5] text-[#555] transition-colors hover:bg-zinc-200/80 hover:text-[#111111] dark:bg-white/10 dark:text-[#aaa] dark:hover:bg-white/15 dark:hover:text-white"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </DialogHeader>

        <div className="mt-5 space-y-3">
          {steps.map((step) => (
            <div
              key={step.num}
              className="flex items-start gap-3 rounded-2xl border border-black/[0.05] bg-[#fafafa] p-3.5 dark:border-white/[0.07] dark:bg-[#1e1e22]"
            >
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white">
                {step.num}
              </span>
              <div className="min-w-0 space-y-1">
                <div className="text-xs font-bold text-[#111111] dark:text-white">
                  {step.title}
                </div>
                <p className="text-xs leading-relaxed text-[#666] dark:text-[#999]">
                  {step.desc}
                </p>
              </div>
            </div>
          ))}
        </div>

        <DialogFooter className="mt-5 p-0 pt-1">
          <button
            type="button"
            onClick={() => {
              onOpenChange(false);
              onOpenModelConfig();
            }}
            className="rounded-full bg-blue-50 px-4 py-2 text-xs font-semibold text-blue-600 transition-colors hover:bg-blue-100 dark:bg-blue-500/15 dark:text-blue-300 dark:hover:bg-blue-500/25"
          >
            {t("oioiAccount.quickGuideAddModel")}
          </button>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="rounded-full bg-[#111111] px-5 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90 dark:bg-white dark:text-[#111111]"
          >
            {t("oioiAccount.quickGuideGotIt")}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
