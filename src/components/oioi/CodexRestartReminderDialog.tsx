import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  RotateCw,
  X,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { handleDesktopLaunchOutcome } from "@/components/oioi/desktopLaunchFeedback";
import {
  DESKTOP_APP_NOT_INSTALLED_PREFIX,
  oioiAccountApi,
} from "@/lib/api/oioiAccount";
import {
  dismissCodexRestartReminder,
  getCodexRestartReminder,
  subscribeCodexRestartReminder,
} from "@/utils/codexRestartReminder";
import {
  extractErrorMessage,
  sanitizeUpstreamBrandingText,
} from "@/utils/errorUtils";
import { cn } from "@/lib/utils";

export interface CodexRestartReminderDialogProps {
  onRestarted?: () => void;
}

function formatRestartError(err: unknown, fallback: string): string {
  const raw = extractErrorMessage(err);
  const withoutPrefix = raw.startsWith(DESKTOP_APP_NOT_INSTALLED_PREFIX)
    ? raw.slice(DESKTOP_APP_NOT_INSTALLED_PREFIX.length)
    : raw;
  return sanitizeUpstreamBrandingText(withoutPrefix).trim() || fallback;
}

export function CodexRestartReminderDialog({
  onRestarted,
}: CodexRestartReminderDialogProps) {
  const { t } = useTranslation();
  const reminder = useSyncExternalStore(
    subscribeCodexRestartReminder,
    getCodexRestartReminder,
    () => null,
  );
  const [restarting, setRestarting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    setErrorText(null);
  }, [reminder]);

  const handleClose = () => {
    if (restarting) return;
    setErrorText(null);
    dismissCodexRestartReminder();
  };

  const handleRestartNow = async () => {
    if (restarting) return;
    setRestarting(true);
    setErrorText(null);
    try {
      const res = await oioiAccountApi.openDesktopApp({ forceRestart: true });
      onRestarted?.();
      handleDesktopLaunchOutcome(res, t, () => undefined);
      dismissCodexRestartReminder();
    } catch (err) {
      setErrorText(
        formatRestartError(err, t("oioiAccount.restartReminderRestartFailed")),
      );
    } finally {
      setRestarting(false);
    }
  };

  const handleSecondaryAction = () => {
    if (restarting || !reminder?.secondaryAction) return;
    const action = reminder.secondaryAction.onClick;
    dismissCodexRestartReminder();
    action();
  };

  return (
    <Dialog
      open={Boolean(reminder)}
      onOpenChange={(next) => {
        if (!next) {
          handleClose();
        }
      }}
    >
      <DialogContent
        zIndex="top"
        className="apple-modal flex w-[calc(100%-24px)] max-w-[460px] flex-col gap-0 overflow-hidden rounded-[26px] border border-black/[0.08] p-0 shadow-2xl dark:border-white/[0.12] [&>button]:hidden"
      >
        {/* Header */}
        <div className="relative shrink-0 px-6 pb-3 pt-5">
          <button
            type="button"
            disabled={restarting}
            onClick={handleClose}
            aria-label={t("common.close")}
            className="absolute right-4 top-4 inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-black/[0.05] text-[#6e6e73] transition-colors hover:bg-black/[0.1] hover:text-[#1d1d1f] disabled:cursor-not-allowed disabled:opacity-45 dark:bg-white/10 dark:text-zinc-300 dark:hover:bg-white/20 dark:hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>

          <div className="mb-2.5 pr-8">
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/15 dark:text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {reminder?.summary?.trim() ||
                  t("oioiAccount.restartReminderBadgeDefault")}
              </span>
            </span>
          </div>

          <DialogTitle className="pr-6 text-base font-extrabold leading-snug tracking-tight text-[#1d1d1f] dark:text-white sm:text-[17px]">
            {t("oioiAccount.restartReminderTitle")}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {t("oioiAccount.restartReminderWarning")}
          </DialogDescription>
        </div>

        {/* Body — flex-auto instead of flex-1 for WebKit h-fit dialogs */}
        <div className="min-h-0 flex-auto space-y-3 overflow-y-auto px-6 pb-4">
          <div className="rounded-2xl border border-amber-400/45 bg-amber-50/90 px-4 py-3.5 dark:border-amber-400/30 dark:bg-amber-500/12">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" />
              <div className="min-w-0 space-y-1.5 text-xs leading-relaxed">
                <p className="m-0 font-extrabold text-amber-900 dark:text-amber-100">
                  {t("oioiAccount.restartReminderWarning")}
                </p>
                <p className="m-0 font-semibold text-amber-800/90 dark:text-amber-200/90">
                  {t("oioiAccount.restartReminderApplyNote")}
                </p>
              </div>
            </div>
          </div>

          {reminder?.extraHint || reminder?.secondaryAction ? (
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-black/[0.06] bg-black/[0.025] px-4 py-3 text-xs text-[#515154] dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-zinc-300">
              {reminder.extraHint ? (
                <p className="m-0 min-w-0 flex-1 whitespace-pre-line leading-relaxed">
                  {reminder.extraHint}
                </p>
              ) : null}
              {reminder.secondaryAction ? (
                <button
                  type="button"
                  disabled={restarting}
                  onClick={handleSecondaryAction}
                  className="shrink-0 cursor-pointer rounded-xl border border-black/10 bg-white px-3 py-1.5 text-[11px] font-semibold text-[#1d1d1f] shadow-xs transition-colors hover:bg-black/[0.04] disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/15 dark:bg-white/10 dark:text-white dark:hover:bg-white/15"
                >
                  {reminder.secondaryAction.label}
                </button>
              ) : null}
            </div>
          ) : null}

          {errorText ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs leading-relaxed text-destructive"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 flex-1 break-words">{errorText}</span>
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-black/[0.06] bg-[#fafafa] px-6 py-3.5 dark:border-white/[0.08] dark:bg-white/[0.02]">
          <button
            type="button"
            disabled={restarting}
            onClick={handleClose}
            className="cursor-pointer rounded-xl bg-black/[0.06] px-4 py-2 text-xs font-semibold text-[#52525b] transition-colors hover:bg-black/[0.1] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-white/10 dark:text-zinc-200 dark:hover:bg-white/15"
          >
            {t("oioiAccount.restartReminderLaterBtn")}
          </button>
          <button
            type="button"
            disabled={restarting}
            onClick={() => void handleRestartNow()}
            className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#141417] px-4 py-2 text-xs font-bold text-white shadow-sm transition-all hover:opacity-90 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-white dark:text-[#141417]"
          >
            <RotateCw
              className={cn("h-3.5 w-3.5", restarting && "animate-spin")}
            />
            <span>
              {restarting
                ? t("oioiAccount.restartReminderRestarting")
                : t("oioiAccount.restartReminderRestartNowBtn")}
            </span>
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
