import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  Check,
  Copy,
  Gift,
  RefreshCw,
  Share2,
  Sparkles,
  Ticket,
  UserPlus,
  X,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { copyText } from "@/lib/clipboard";
import { toast } from "@/lib/toast";
import {
  oioiAccountApi,
  type OiOiPortalInviteRecord,
  type OiOiPortalInvitesView,
} from "@/lib/api/oioiAccount";
import { resolveUiLang } from "@/components/oioi/subscriptionFormat";
import { sanitizeUpstreamBrandingText } from "@/utils/errorUtils";
import { cn } from "@/lib/utils";

export function formatInviteRatePercent(rateBps: number): string {
  if (!Number.isFinite(rateBps) || rateBps <= 0) {
    return "5%";
  }
  const pct = rateBps / 100;
  return `${Number.isInteger(pct) ? pct.toFixed(0) : pct.toFixed(2).replace(/\.?0+$/, "")}%`;
}

export function formatInviteFenYuan(fen: number): string {
  if (!Number.isFinite(fen) || fen <= 0) {
    return "0.00";
  }
  return (Math.round(fen) / 100).toFixed(2);
}

function formatInviteTime(
  iso: string | null | undefined,
  locale: string,
): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function errMsg(err: unknown, fallback: string): string {
  const raw =
    err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const cleaned = sanitizeUpstreamBrandingText(raw).trim();
  return cleaned || fallback;
}

type CopiedField = "link" | "code" | "share" | null;

export interface OiOiInviteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApplyRebate?: () => void;
}

export function OiOiInviteDialog({
  open,
  onOpenChange,
  onApplyRebate,
}: OiOiInviteDialogProps) {
  const { t, i18n } = useTranslation();
  const uiLang = resolveUiLang(i18n.language);
  const dateLocale = uiLang === "en" ? "en-US" : "zh-CN";

  const [data, setData] = useState<OiOiPortalInvitesView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<CopiedField>(null);

  const requestSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const copyTimerRef = useRef<number | null>(null);
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const loadInvites = useCallback(async () => {
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    setLoading(true);
    setError(null);
    try {
      const res = await oioiAccountApi.getPortalInvites();
      if (!mountedRef.current || requestSeqRef.current !== seq) return;
      setData(res);
    } catch (err) {
      if (!mountedRef.current || requestSeqRef.current !== seq) return;
      setError(errMsg(err, tRef.current("oioiAccount.inviteModalLoadFailed")));
    } finally {
      if (mountedRef.current && requestSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadInvites();
  }, [open, loadInvites]);

  const markCopied = useCallback((field: Exclude<CopiedField, null>) => {
    setCopiedField(field);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      if (mountedRef.current) {
        setCopiedField(null);
      }
    }, 2000);
  }, []);

  const handleCopy = useCallback(
    async (
      field: Exclude<CopiedField, null>,
      value: string,
      successToast: string,
    ) => {
      const trimmed = value.trim();
      if (!trimmed) return;
      try {
        await copyText(trimmed);
        if (!mountedRef.current) return;
        markCopied(field);
        toast.success(successToast);
      } catch {
        toast.error(t("oioiAccount.inviteModalCopyFailed"));
      }
    },
    [markCopied, t],
  );

  const rateText = formatInviteRatePercent(data?.commissionRateBps ?? 500);
  const rechargeLimit = data?.commissionRechargeLimit ?? 0;
  const inviteUrl = data?.inviteUrl.trim() ?? "";
  const inviteCode = data?.inviteCode.trim() ?? "";
  const records = data?.records ?? [];
  const shareText = inviteUrl
    ? t("oioiAccount.inviteModalShareText", {
        url: inviteUrl,
        code: inviteCode || "-",
      })
    : "";

  const renderRecordBadge = (record: OiOiPortalInviteRecord) => {
    switch (record.kind) {
      case "codex_subscription":
        return (
          <span className="inline-flex shrink-0 items-center rounded-full border border-amber-400/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:border-amber-400/30 dark:bg-amber-400/15 dark:text-amber-300">
            {t("oioiAccount.inviteModalRecordKindCodex")}
          </span>
        );
      case "recharge":
        return (
          <span className="inline-flex shrink-0 items-center rounded-full border border-blue-400/30 bg-blue-500/10 px-2 py-0.5 text-[10px] font-semibold text-blue-700 dark:border-blue-400/25 dark:bg-blue-400/15 dark:text-blue-300">
            {t("oioiAccount.inviteModalRecordKindRecharge")}
          </span>
        );
      case "register":
        return (
          <span className="inline-flex shrink-0 items-center rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/15 dark:text-emerald-300">
            {t("oioiAccount.inviteModalRecordKindRegister")}
          </span>
        );
      default:
        return (
          <span className="inline-flex shrink-0 items-center rounded-full border border-black/10 bg-black/[0.04] px-2 py-0.5 text-[10px] font-semibold text-[#52525b] dark:border-white/15 dark:bg-white/10 dark:text-zinc-300">
            {t("oioiAccount.inviteModalRecordKindOther")}
          </span>
        );
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        zIndex="nested"
        className="flex max-h-[88vh] w-[calc(100%-24px)] max-w-[540px] flex-col gap-0 overflow-hidden rounded-[26px] border border-amber-300/40 bg-white p-0 shadow-2xl dark:border-amber-400/25 dark:bg-[#181c26] [&>button]:hidden"
      >
        {/* Black-Gold Luxury Banner */}
        <div
          className="relative shrink-0 px-6 pb-5 pt-5 text-white"
          style={{
            background:
              "radial-gradient(120% 100% at 88% 8%, rgba(247, 212, 122, 0.24) 0%, rgba(247, 212, 122, 0) 56%), linear-gradient(135deg, #27252d 0%, #16161b 52%, #0c0c10 100%)",
          }}
        >
          <div className="absolute right-4 top-4 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadInvites()}
              disabled={loading}
              aria-label={t("oioiAccount.inviteModalRefreshAria")}
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white/80 transition-colors hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw
                className={cn("h-3.5 w-3.5", loading && "animate-spin")}
              />
            </button>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label={t("oioiAccount.inviteModalCloseAria")}
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white/80 transition-colors hover:bg-white/20"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mb-2.5 inline-flex items-center gap-1.5 rounded-full border border-[#f7d47a]/40 bg-[#f7d47a]/20 px-2.5 py-1 text-[11px] font-bold text-[#f7d47a]">
            <Sparkles className="h-3 w-3" />
            <span>{t("oioiAccount.inviteModalBadge")}</span>
          </div>

          <DialogTitle className="pr-16 text-lg font-extrabold tracking-tight text-white">
            {t("oioiAccount.inviteModalTitlePrefix")}
            <span className="text-[#f7d47a]">{rateText}</span>
            {t("oioiAccount.inviteModalTitleSuffix")}
          </DialogTitle>
          <DialogDescription className="mt-1 text-xs leading-relaxed text-white/70">
            {rechargeLimit > 0
              ? t("oioiAccount.inviteModalDescWithLimit", {
                  rate: rateText,
                  limit: rechargeLimit,
                })
              : t("oioiAccount.inviteModalDesc", { rate: rateText })}
          </DialogDescription>

          <div className="mt-4 grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-white/10 bg-white/[0.06] p-2.5 text-center">
              <p className="text-[10px] text-white/60">
                {t("oioiAccount.inviteModalStatInvitees")}
              </p>
              <p className="mt-0.5 font-mono text-base font-extrabold text-white">
                {t("oioiAccount.inviteModalStatInviteesUnit", {
                  count: data?.inviteeCount ?? 0,
                })}
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.06] p-2.5 text-center">
              <p className="text-[10px] text-white/60">
                {t("oioiAccount.inviteModalStatTotalRebate")}
              </p>
              <p className="mt-0.5 font-mono text-base font-extrabold text-emerald-400">
                ¥{formatInviteFenYuan(data?.totalEarnedFen ?? 0)}
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.06] p-2.5 text-center">
              <p className="text-[10px] text-white/60">
                {t("oioiAccount.inviteModalStatAvailableRebate")}
              </p>
              <p className="mt-0.5 font-mono text-base font-extrabold text-[#f7d47a]">
                ¥{formatInviteFenYuan(data?.rebateBalanceFen ?? 0)}
              </p>
            </div>
          </div>
        </div>

        {/* Scrollable Body — flex-auto instead of flex-1 for WebKit h-fit dialogs */}
        <div className="min-h-0 flex-auto space-y-4 overflow-y-auto px-5 py-4">
          {loading && !data ? (
            <div className="flex flex-col items-center justify-center gap-2 py-10 text-xs text-[#6e6e73] dark:text-zinc-400">
              <RefreshCw className="h-5 w-5 animate-spin text-amber-500" />
              <span>{t("oioiAccount.inviteModalLoading")}</span>
            </div>
          ) : error && !data ? (
            <div className="rounded-2xl border border-destructive/25 bg-destructive/10 px-4 py-6 text-center">
              <AlertCircle className="mx-auto mb-2 h-5 w-5 text-destructive" />
              <p className="text-xs leading-relaxed text-destructive">
                {error}
              </p>
              <button
                type="button"
                onClick={() => void loadInvites()}
                className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[#141417] px-4 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 dark:bg-white dark:text-[#141417]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{t("oioiAccount.inviteModalRetry")}</span>
              </button>
            </div>
          ) : (
            <>
              {error ? (
                <div className="flex items-center gap-2 rounded-xl border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span className="min-w-0 flex-1 break-words">{error}</span>
                </div>
              ) : null}

              {/* Exclusive Referral Link */}
              <div>
                <label
                  htmlFor="oioi-invite-link-input"
                  className="mb-1.5 block text-xs font-semibold text-[#52525b] dark:text-zinc-300"
                >
                  {t("oioiAccount.inviteModalLinkLabel")}
                </label>
                <div className="flex items-center gap-2 rounded-2xl border border-black/[0.07] bg-[#f4f5f8] p-1.5 pl-3 dark:border-white/10 dark:bg-[#11141c]">
                  <input
                    id="oioi-invite-link-input"
                    type="text"
                    readOnly
                    value={inviteUrl}
                    placeholder={t("oioiAccount.inviteModalLinkEmpty")}
                    className="min-w-0 flex-1 truncate bg-transparent font-mono text-xs text-[#111827] placeholder:text-[#86868b] focus:outline-none dark:text-zinc-200"
                  />
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!inviteUrl}
                      onClick={() =>
                        void handleCopy(
                          "link",
                          inviteUrl,
                          t("oioiAccount.inviteModalLinkCopiedToast"),
                        )
                      }
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#141417] px-3 py-2 text-xs font-bold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-white dark:text-[#141417]"
                    >
                      {copiedField === "link" ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {copiedField === "link"
                          ? t("oioiAccount.inviteModalCopied")
                          : t("oioiAccount.inviteModalCopyLink")}
                      </span>
                    </button>
                    {onApplyRebate ? (
                      <button
                        type="button"
                        onClick={onApplyRebate}
                        className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-xl border border-amber-400/50 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800 transition-colors hover:border-amber-400/80 hover:bg-amber-100/80 active:scale-[0.98] dark:border-amber-400/35 dark:bg-amber-400/15 dark:text-amber-200 dark:hover:bg-amber-400/25"
                      >
                        <Ticket className="h-3.5 w-3.5 shrink-0" />
                        <span>{t("oioiAccount.inviteModalApplyRebate")}</span>
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>

              {/* Invite Code + Share Copy */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-200/70 bg-amber-50/70 px-4 py-3 text-xs dark:border-amber-400/20 dark:bg-amber-500/10">
                  <div className="min-w-0 truncate">
                    <span className="text-[#785315] dark:text-amber-200">
                      {t("oioiAccount.inviteModalCodeLabel")}
                    </span>
                    <span className="ml-1 font-mono font-extrabold text-[#111827] dark:text-white">
                      {inviteCode || t("oioiAccount.inviteModalCodeEmpty")}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={!inviteCode}
                    onClick={() =>
                      void handleCopy(
                        "code",
                        inviteCode,
                        t("oioiAccount.inviteModalCodeCopiedToast", {
                          code: inviteCode,
                        }),
                      )
                    }
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap font-bold text-amber-700 hover:underline disabled:cursor-not-allowed disabled:opacity-45 dark:text-amber-300"
                  >
                    {copiedField === "code" ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {copiedField === "code"
                        ? t("oioiAccount.inviteModalCopied")
                        : t("oioiAccount.inviteModalCopyCode")}
                    </span>
                  </button>
                </div>

                <button
                  type="button"
                  disabled={!shareText}
                  onClick={() =>
                    void handleCopy(
                      "share",
                      shareText,
                      t("oioiAccount.inviteModalShareCopiedToast"),
                    )
                  }
                  className="gold-recharge-btn inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-extrabold transition-all active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {copiedField === "share" ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Share2 className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {copiedField === "share"
                      ? t("oioiAccount.inviteModalCopied")
                      : t("oioiAccount.inviteModalCopyShareBtn")}
                  </span>
                </button>
              </div>

              {/* Invite & Rebate Records */}
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#52525b] dark:text-zinc-300">
                    <Gift className="h-3.5 w-3.5 text-amber-500" />
                    <span>{t("oioiAccount.inviteModalRecordsTitle")}</span>
                  </div>
                  <span className="rounded-full bg-black/[0.04] px-2 py-0.5 text-[10px] font-medium tabular-nums text-[#6e6e73] dark:bg-white/[0.08] dark:text-zinc-400">
                    {t("oioiAccount.inviteModalRecordsCount", {
                      count: records.length,
                    })}
                  </span>
                </div>

                {records.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-black/[0.08] bg-[#f8f9fb] px-4 py-6 text-center text-xs text-[#6e6e73] dark:border-white/10 dark:bg-white/[0.02] dark:text-zinc-400">
                    <UserPlus className="h-4 w-4 text-[#86868b]" />
                    <span>{t("oioiAccount.inviteModalRecordsEmpty")}</span>
                  </div>
                ) : (
                  <div className="max-h-[220px] divide-y divide-black/[0.05] overflow-y-auto rounded-2xl border border-black/[0.06] bg-[#f8f9fb] dark:divide-white/[0.06] dark:border-white/10 dark:bg-[#11141c]">
                    {records.map((record, index) => {
                      const isRegister = record.kind === "register";
                      const formattedTime = formatInviteTime(
                        record.createdAt,
                        dateLocale,
                      );
                      return (
                        <div
                          key={`${record.kind}-${record.username}-${record.createdAt}-${index}`}
                          className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {renderRecordBadge(record)}
                              <span className="truncate text-xs font-semibold text-[#111827] dark:text-white">
                                {record.username}
                              </span>
                              {record.planName ? (
                                <span className="truncate text-[11px] text-[#6e6e73] dark:text-zinc-400">
                                  · {record.planName}
                                </span>
                              ) : null}
                            </div>
                            {formattedTime ? (
                              <p className="mt-0.5 text-[10px] tabular-nums text-[#86868b]">
                                {formattedTime}
                              </p>
                            ) : null}
                          </div>

                          <div className="shrink-0 text-right">
                            {isRegister ? (
                              <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                                {t("oioiAccount.inviteModalRecordRegistered")}
                              </span>
                            ) : (
                              <>
                                <p className="font-mono text-xs font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                                  +¥{formatInviteFenYuan(record.rebateFen)}
                                </p>
                                {record.rechargeFen > 0 ? (
                                  <p className="text-[10px] tabular-nums text-[#86868b]">
                                    {t(
                                      "oioiAccount.inviteModalRecordOrderAmount",
                                      {
                                        amount: formatInviteFenYuan(
                                          record.rechargeFen,
                                        ),
                                      },
                                    )}
                                  </p>
                                ) : null}
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-black/[0.06] bg-[#fafafa] px-5 py-3 dark:border-white/[0.08] dark:bg-white/[0.02]">
          <p className="min-w-0 flex-1 text-[11px] leading-snug text-[#6e6e73] dark:text-zinc-400">
            {t("oioiAccount.inviteModalFooterHint")}
          </p>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="shrink-0 cursor-pointer rounded-xl bg-black/[0.06] px-4 py-2 text-xs font-semibold text-[#52525b] transition-colors hover:bg-black/[0.1] dark:bg-white/10 dark:text-zinc-200 dark:hover:bg-white/15"
          >
            {t("oioiAccount.inviteModalCloseBtn")}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
