import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  Clock,
  ExternalLink,
  Inbox,
  Loader2,
  LogIn,
  MessageSquarePlus,
  RefreshCw,
  Send,
  ShieldAlert,
  Ticket,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  OiOiGroupBuyJoinDialog,
  type GroupBuyJoinTarget,
} from "@/components/oioi/OiOiGroupBuyJoinDialog";
import { settingsApi } from "@/lib/api/settings";
import {
  EMAIL_VERIFICATION_REQUIRED_PREFIX,
  oioiAccountApi,
  type OiOiPortalGroupInvite,
  type OiOiPortalInboxView,
  type OiOiPortalTicket,
  type OiOiPortalTicketCategory,
} from "@/lib/api/oioiAccount";
import { markGroupNoticeSeen } from "@/lib/oioiAnnouncement";
import { resolveUiLang } from "@/components/oioi/subscriptionFormat";
import { sanitizeUpstreamBrandingText } from "@/utils/errorUtils";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

export interface TicketsPageProps {
  authenticated: boolean;
  initialCategory?: OiOiPortalTicketCategory;
  categoryNonce?: number;
  initialTab?: "submit" | "inbox";
  initialInboxFilter?: "all" | "tickets" | "broadcasts";
  navigationNonce?: number;
  onRequestLogin: () => void;
  onAuthStateChange?: (authenticated: boolean) => void;
  onUnreadCountChange?: (count: number) => void;
  onSubscriptionUpdated?: () => void;
}

const MAX_TICKET_CHARS = 2000;
const MIN_TICKET_CHARS = 5;

const TICKET_CATEGORIES: readonly OiOiPortalTicketCategory[] = [
  "agent",
  "billing",
  "api",
  "canvas",
  "other",
];

function extractError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  if (typeof err === "string" && err.trim()) return err.trim();
  return fallback;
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

function formatFeePercent(bps?: number): string {
  const effective = typeof bps === "number" && bps > 0 ? bps : 500;
  return (effective / 100).toFixed(effective % 100 === 0 ? 0 : 1);
}

export function TicketsPage({
  authenticated,
  initialCategory = "agent",
  categoryNonce = 0,
  initialTab = "submit",
  initialInboxFilter = "all",
  navigationNonce = 0,
  onRequestLogin,
  onAuthStateChange,
  onUnreadCountChange,
  onSubscriptionUpdated,
}: TicketsPageProps) {
  const { t, i18n } = useTranslation();
  const uiLang = resolveUiLang(i18n.language);
  const dateLocale = uiLang === "en" ? "en-US" : "zh-CN";

  const [checkingAuth, setCheckingAuth] = useState(!authenticated);
  const [sessionReady, setSessionReady] = useState(authenticated);
  const [inbox, setInbox] = useState<OiOiPortalInboxView | null>(null);
  const [loadingInbox, setLoadingInbox] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<"submit" | "inbox">(initialTab);
  const [inboxFilter, setInboxFilter] = useState<
    "all" | "tickets" | "broadcasts"
  >(initialInboxFilter);
  const [category, setCategory] =
    useState<OiOiPortalTicketCategory>(initialCategory);
  const [content, setContent] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [markingRead, setMarkingRead] = useState(false);
  const [emailVerifyGate, setEmailVerifyGate] = useState(false);
  const [joinTarget, setJoinTarget] = useState<GroupBuyJoinTarget | null>(null);
  const [joinOpen, setJoinOpen] = useState(false);
  const [submittingRefundGroupNo, setSubmittingRefundGroupNo] = useState<
    string | null
  >(null);

  const markingReadRef = useRef(false);
  const handledNonceRef = useRef(categoryNonce);
  const handledNavNonceRef = useRef(navigationNonce);

  useEffect(() => {
    if (categoryNonce > 0 && categoryNonce !== handledNonceRef.current) {
      handledNonceRef.current = categoryNonce;
      setCategory(initialCategory);
      setActiveTab("submit");
    }
  }, [categoryNonce, initialCategory]);

  const loadInbox = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoadingInbox(true);
      }
      setLoadError(null);
      try {
        const data = await oioiAccountApi.getPortalInbox();
        setInbox(data);
        setSessionReady(true);
        setEmailVerifyGate(!data.emailVerified);
        onAuthStateChange?.(true);
        onUnreadCountChange?.(data.unreadCount ?? 0);
      } catch (err) {
        const msg = extractError(err, t("oioiTickets.loadFailed"));
        setLoadError(msg);
        const sess = await oioiAccountApi.getSession().catch(() => null);
        if (sess && !sess.authenticated) {
          setSessionReady(false);
          setInbox(null);
          onAuthStateChange?.(false);
          onUnreadCountChange?.(0);
        }
      } finally {
        setLoadingInbox(false);
      }
    },
    [onAuthStateChange, onUnreadCountChange, t],
  );

  useEffect(() => {
    if (navigationNonce > 0 && navigationNonce !== handledNavNonceRef.current) {
      handledNavNonceRef.current = navigationNonce;
      setActiveTab(initialTab);
      setInboxFilter(initialInboxFilter);
      if (initialTab === "inbox" && sessionReady) {
        void loadInbox(true);
      }
    }
  }, [
    navigationNonce,
    initialTab,
    initialInboxFilter,
    sessionReady,
    loadInbox,
  ]);

  useEffect(() => {
    let cancelled = false;
    if (authenticated) {
      setSessionReady(true);
      setCheckingAuth(false);
      void loadInbox();
      return () => {
        cancelled = true;
      };
    }

    setCheckingAuth(true);
    void oioiAccountApi
      .getSession()
      .then((sess) => {
        if (cancelled) return;
        if (sess.authenticated) {
          setSessionReady(true);
          onAuthStateChange?.(true);
          void loadInbox();
        } else {
          setSessionReady(false);
          setInbox(null);
          onUnreadCountChange?.(0);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSessionReady(false);
          setInbox(null);
        }
      })
      .finally(() => {
        if (!cancelled) setCheckingAuth(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authenticated, loadInbox, onAuthStateChange, onUnreadCountChange]);

  const markAllRead = useCallback(
    async (silent = false) => {
      if (markingReadRef.current) return;
      markingReadRef.current = true;
      setMarkingRead(true);
      try {
        const res = await oioiAccountApi.markPortalInboxRead();
        const nextUnread = res.unreadCount ?? 0;
        setInbox((prev) =>
          prev
            ? {
                ...prev,
                unreadCount: nextUnread,
                tickets: prev.tickets.map((tk) => ({
                  ...tk,
                  userUnread: false,
                })),
                broadcasts: prev.broadcasts.map((br) => ({
                  ...br,
                  unread: false,
                })),
              }
            : prev,
        );
        onUnreadCountChange?.(nextUnread);
        if (!silent) {
          toast.success(t("oioiTickets.markReadSuccess"));
        }
      } catch (err) {
        if (!silent) {
          toast.error(extractError(err, t("oioiTickets.markReadFailed")));
        }
      } finally {
        markingReadRef.current = false;
        setMarkingRead(false);
      }
    },
    [onUnreadCountChange, t],
  );

  const hasUnreadReadableMessages = useMemo(
    () =>
      (inbox?.tickets.some((tk) => tk.userUnread) ?? false) ||
      (inbox?.broadcasts.some((br) => br.unread) ?? false),
    [inbox],
  );

  useEffect(() => {
    if (activeTab === "inbox" && inbox && hasUnreadReadableMessages) {
      void markAllRead(true);
    }
  }, [activeTab, inbox, hasUnreadReadableMessages, markAllRead]);

  const handleOpenGroupInvite = useCallback(
    (invite: OiOiPortalGroupInvite) => {
      markGroupNoticeSeen(inbox?.origin, invite.id);
      setJoinTarget({
        groupNo: invite.groupNo,
        planName: invite.planName,
        planSpec: invite.planSpec,
        leaderDisplayName: invite.leaderDisplayName,
        groupAmount: invite.groupAmount,
        discountBps: invite.discountBps,
        refundFeeBps: invite.refundFeeBps,
        expiresAt: invite.expiresAt,
      });
      setJoinOpen(true);
    },
    [inbox?.origin],
  );

  const handleSubmitExpiredRefund = useCallback(
    async (groupNo: string, noticeId: string) => {
      if (submittingRefundGroupNo) return;
      setSubmittingRefundGroupNo(groupNo);
      try {
        const res = await oioiAccountApi.submitGroupBuyRefundTicket(groupNo);
        markGroupNoticeSeen(inbox?.origin, noticeId);
        toast.success(
          t("oioiAccount.groupRefundTicketSubmittedToast", {
            ticketNo: res.ticket.ticketNo,
          }),
        );
        await loadInbox(true);
      } catch (err) {
        const msg =
          err instanceof Error && err.message.trim()
            ? sanitizeUpstreamBrandingText(err.message)
            : t("oioiAccount.groupRefundTicketFailed");
        toast.error(msg);
      } finally {
        setSubmittingRefundGroupNo(null);
      }
    },
    [inbox?.origin, loadInbox, submittingRefundGroupNo, t],
  );

  const categoryLabel = useCallback(
    (cat: string): string => {
      switch (cat) {
        case "agent":
          return t("oioiTickets.catAgent");
        case "billing":
          return t("oioiTickets.catBilling");
        case "api":
          return t("oioiTickets.catApi");
        case "canvas":
          return t("oioiTickets.catCanvas");
        case "rebate":
          return t("oioiTickets.catRebate");
        default:
          return t("oioiTickets.catOther");
      }
    },
    [t],
  );

  const renderStatusBadge = useCallback(
    (status: string) => {
      switch (status) {
        case "replied":
          return (
            <Badge
              variant="outline"
              className="border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
            >
              {t("oioiTickets.statusReplied")}
            </Badge>
          );
        case "closed":
          return (
            <Badge variant="secondary">{t("oioiTickets.statusClosed")}</Badge>
          );
        default:
          return (
            <Badge variant="outline">{t("oioiTickets.statusPending")}</Badge>
          );
      }
    },
    [t],
  );

  const handleOpenAccountVerify = async () => {
    const base = (inbox?.origin || "https://oioiart.com").replace(/\/+$/, "");
    const targetUrl = `${base}/app/account`;
    try {
      await settingsApi.openExternal(targetUrl);
    } catch (err) {
      toast.error(extractError(err, t("oioiTickets.openVerifyFailed")));
    }
  };

  const trimmedLen = useMemo(() => content.trim().length, [content]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = content.trim();
    if (
      trimmed.length < MIN_TICKET_CHARS ||
      trimmed.length > MAX_TICKET_CHARS
    ) {
      toast.error(
        t("oioiTickets.contentLengthError", {
          min: MIN_TICKET_CHARS,
          max: MAX_TICKET_CHARS,
        }),
      );
      return;
    }

    setSubmitting(true);
    try {
      const created: OiOiPortalTicket = await oioiAccountApi.createTicket(
        category,
        trimmed,
      );
      setContent("");
      setEmailVerifyGate(false);
      setInbox((prev) =>
        prev
          ? {
              ...prev,
              emailVerified: true,
              tickets: [created, ...prev.tickets],
            }
          : prev,
      );
      toast.success(
        t("oioiTickets.submitSuccess", { ticketNo: created.ticketNo }),
      );
      setActiveTab("inbox");
      setInboxFilter("all");
    } catch (err) {
      const raw = extractError(err, t("oioiTickets.submitFailed"));
      if (raw.startsWith(EMAIL_VERIFICATION_REQUIRED_PREFIX)) {
        setEmailVerifyGate(true);
        setInbox((prev) => (prev ? { ...prev, emailVerified: false } : prev));
        toast.error(raw.slice(EMAIL_VERIFICATION_REQUIRED_PREFIX.length));
      } else {
        toast.error(raw);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const showBroadcasts = inboxFilter === "all" || inboxFilter === "broadcasts";
  const showTickets = inboxFilter === "all" || inboxFilter === "tickets";
  const groupInvites = inbox?.groupInvites ?? [];
  const groupExpiredNotices = inbox?.groupExpiredNotices ?? [];
  const unreadCount = inbox?.unreadCount ?? 0;
  const noticeSectionCount =
    (inbox?.broadcasts.length ?? 0) +
    groupInvites.length +
    groupExpiredNotices.length;

  return (
    <div
      id="main-content"
      className="min-h-0 flex-1 overflow-y-auto scroll-stable overflow-x-hidden px-6 pb-12 pt-5"
    >
      <div className="mx-auto max-w-[960px] space-y-4">
        {/* 页头卡片 */}
        <section className="rounded-3xl border border-black/[0.08] bg-white p-6 dark:border-white/[0.1] dark:bg-[#141414]">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[#0d0d0d] text-white dark:bg-white dark:text-[#0d0d0d]">
                  <Ticket className="h-4 w-4" />
                </span>
                <h1 className="m-0 text-lg font-semibold text-[#0d0d0d] dark:text-white">
                  {t("oioiTickets.title")}
                </h1>
                <span className="rounded-full bg-[#f4f4f2] px-2.5 py-0.5 text-[11px] font-medium text-[#6e6e6e] dark:bg-[#222222] dark:text-[#a3a3a3]">
                  {t("oioiTickets.syncedBadge")}
                </span>
              </div>
              <p className="text-xs leading-relaxed text-[#6e6e6e] dark:text-[#999]">
                {t("oioiTickets.subtitle")}
              </p>
            </div>

            {sessionReady ? (
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-1 rounded-full bg-[#f4f4f2] p-1 dark:bg-[#202020]">
                  <button
                    type="button"
                    onClick={() => setActiveTab("submit")}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors",
                      activeTab === "submit"
                        ? "bg-white text-[#0d0d0d] shadow-sm dark:bg-[#141414] dark:text-white"
                        : "text-[#6e6e6e] hover:text-[#0d0d0d] dark:text-[#999] dark:hover:text-white",
                    )}
                  >
                    <MessageSquarePlus className="h-3.5 w-3.5" />
                    <span>{t("oioiTickets.tabSubmit")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab("inbox")}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors",
                      activeTab === "inbox"
                        ? "bg-white text-[#0d0d0d] shadow-sm dark:bg-[#141414] dark:text-white"
                        : "text-[#6e6e6e] hover:text-[#0d0d0d] dark:text-[#999] dark:hover:text-white",
                    )}
                  >
                    <Inbox className="h-3.5 w-3.5" />
                    <span>{t("oioiTickets.tabInbox")}</span>
                    {unreadCount > 0 ? (
                      <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-semibold text-white">
                        {unreadCount > 99 ? "99+" : unreadCount}
                      </span>
                    ) : null}
                  </button>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={loadingInbox}
                  onClick={() => void loadInbox()}
                  className="h-8 rounded-full px-3 text-xs"
                >
                  <RefreshCw
                    className={cn(
                      "me-1.5 h-3.5 w-3.5",
                      loadingInbox && "animate-spin",
                    )}
                  />
                  {t("common.refresh")}
                </Button>
              </div>
            ) : null}
          </div>
        </section>

        {checkingAuth ? (
          <section className="flex items-center justify-center rounded-3xl border border-black/[0.08] bg-white p-10 text-xs text-[#6e6e6e] dark:border-white/[0.1] dark:bg-[#141414] dark:text-[#999]">
            <Loader2 className="me-2 h-4 w-4 animate-spin" />
            <span>{t("oioiAccount.checkingSession")}</span>
          </section>
        ) : !sessionReady ? (
          /* 未登录引导卡 */
          <section className="flex flex-col items-start justify-between gap-4 rounded-3xl border border-black/[0.08] bg-white p-6 dark:border-white/[0.1] dark:bg-[#141414] sm:flex-row sm:items-center">
            <div className="space-y-1">
              <h2 className="m-0 text-sm font-semibold text-[#0d0d0d] dark:text-white">
                {t("oioiTickets.signInTitle")}
              </h2>
              <p className="m-0 text-xs leading-relaxed text-[#6e6e6e] dark:text-[#999]">
                {t("oioiTickets.signInDesc")}
              </p>
            </div>
            <Button
              type="button"
              onClick={onRequestLogin}
              className="shrink-0 rounded-full bg-[#0d0d0d] px-4 text-xs text-white hover:opacity-90 dark:bg-white dark:text-[#0d0d0d]"
            >
              <LogIn className="me-1.5 h-3.5 w-3.5" />
              {t("oioiAccount.loginButton")}
            </Button>
          </section>
        ) : loadError && !inbox ? (
          <section className="flex items-center justify-between gap-3 rounded-3xl border border-red-500/30 bg-red-500/5 p-5 text-xs text-red-700 dark:text-red-300">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{loadError}</span>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void loadInbox()}
              className="rounded-full text-xs"
            >
              {t("common.retry")}
            </Button>
          </section>
        ) : activeTab === "submit" ? (
          /* 提交工单表单 */
          <section className="rounded-3xl border border-black/[0.08] bg-white p-6 dark:border-white/[0.1] dark:bg-[#141414]">
            {groupInvites.length > 0 ? (
              <div
                data-testid="tickets-submit-group-banner"
                className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/25 bg-rose-500/[0.07] px-4 py-3 text-xs dark:border-rose-400/25 dark:bg-rose-500/12"
              >
                <div className="flex min-w-0 items-center gap-2.5 text-rose-800 dark:text-rose-200">
                  <Users className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-300" />
                  <span className="font-medium leading-relaxed">
                    {t("oioiTickets.groupInviteBannerTitle", {
                      leader:
                        groupInvites[0].leaderDisplayName ||
                        `#${groupInvites[0].leaderUserId}`,
                      plan: groupInvites[0].planName,
                      amount: groupInvites[0].groupAmount,
                    })}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 rounded-full text-xs"
                    onClick={() => {
                      setActiveTab("inbox");
                      setInboxFilter("all");
                    }}
                  >
                    {t("oioiTickets.groupInviteBannerViewInbox")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    className="h-8 rounded-full bg-rose-600 text-xs text-white hover:bg-rose-700"
                    onClick={() => handleOpenGroupInvite(groupInvites[0])}
                  >
                    {t("oioiTickets.groupInviteBannerAction")}
                  </Button>
                </div>
              </div>
            ) : null}
            {emailVerifyGate || (inbox && !inbox.emailVerified) ? (
              <div className="mb-5 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs">
                <div className="flex items-start gap-2.5">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div className="flex-1 space-y-2">
                    <div className="font-semibold text-[#0d0d0d] dark:text-white">
                      {t("oioiTickets.verifyEmailTitle")}
                    </div>
                    <p className="m-0 leading-relaxed text-[#525252] dark:text-[#d4d4d4]">
                      {inbox?.email?.trim()
                        ? t("oioiTickets.verifyEmailDescWithAddr", {
                            email: inbox.email,
                          })
                        : t("oioiTickets.verifyEmailDescNoAddr")}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => void handleOpenAccountVerify()}
                        className="h-8 rounded-full bg-[#0d0d0d] px-3.5 text-xs text-white hover:opacity-90 dark:bg-white dark:text-[#0d0d0d]"
                      >
                        <ExternalLink className="me-1.5 h-3.5 w-3.5" />
                        {t("oioiTickets.openVerifyPage")}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={loadingInbox}
                        onClick={() => void loadInbox()}
                        className="h-8 rounded-full px-3.5 text-xs"
                      >
                        <RefreshCw
                          className={cn(
                            "me-1.5 h-3.5 w-3.5",
                            loadingInbox && "animate-spin",
                          )}
                        />
                        {t("oioiTickets.refreshVerifyStatus")}
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
              <div className="space-y-2">
                <div className="text-xs font-medium text-[#0d0d0d] dark:text-white">
                  {t("oioiTickets.categoryLabel")}
                </div>
                <div className="flex flex-wrap gap-2">
                  {TICKET_CATEGORIES.map((cat) => {
                    const selected = category === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setCategory(cat)}
                        className={cn(
                          "rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors",
                          selected
                            ? "border-[#0d0d0d] bg-[#0d0d0d] text-white dark:border-white dark:bg-white dark:text-[#0d0d0d]"
                            : "border-black/[0.1] bg-[#f9f9f8] text-[#404040] hover:border-black/25 dark:border-white/[0.12] dark:bg-[#1c1c1c] dark:text-[#d4d4d4] dark:hover:border-white/30",
                        )}
                      >
                        {categoryLabel(cat)}
                      </button>
                    );
                  })}
                </div>
                {category === "billing" ? (
                  <p className="m-0 pt-1 text-xs leading-relaxed text-[#6e6e6e] dark:text-[#a3a3a3]">
                    {t("oioiTickets.billingTip")}
                  </p>
                ) : null}
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <label
                    htmlFor="oioi-ticket-content"
                    className="font-medium text-[#0d0d0d] dark:text-white"
                  >
                    {t("oioiTickets.contentLabel")}
                  </label>
                  <span
                    className={cn(
                      "tabular-nums",
                      trimmedLen > MAX_TICKET_CHARS
                        ? "text-red-500"
                        : "text-[#6e6e6e] dark:text-[#999]",
                    )}
                  >
                    {t("oioiTickets.charCounter", {
                      count: trimmedLen,
                      max: MAX_TICKET_CHARS,
                    })}
                  </span>
                </div>
                <textarea
                  id="oioi-ticket-content"
                  rows={6}
                  maxLength={MAX_TICKET_CHARS}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder={
                    category === "billing"
                      ? t("oioiTickets.billingPlaceholder")
                      : t("oioiTickets.contentPlaceholder", {
                          min: MIN_TICKET_CHARS,
                          max: MAX_TICKET_CHARS,
                        })
                  }
                  className="w-full resize-y rounded-2xl border border-black/[0.12] bg-[#f9f9f8] px-4 py-3 text-sm leading-relaxed text-[#0d0d0d] outline-none transition-colors placeholder:text-[#999] focus:border-[#0d0d0d] focus:bg-white dark:border-white/[0.14] dark:bg-[#1c1c1c] dark:text-white dark:placeholder:text-[#6e6e6e] dark:focus:border-white dark:focus:bg-[#181818]"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-[#6e6e6e] dark:text-[#999]">
                    {t("oioiTickets.rateLimitHint", {
                      min: MIN_TICKET_CHARS,
                      max: MAX_TICKET_CHARS,
                    })}
                  </span>
                  <Button
                    type="submit"
                    disabled={
                      submitting ||
                      trimmedLen < MIN_TICKET_CHARS ||
                      trimmedLen > MAX_TICKET_CHARS
                    }
                    className="rounded-full bg-[#0d0d0d] px-5 text-xs text-white hover:opacity-90 disabled:opacity-45 dark:bg-white dark:text-[#0d0d0d]"
                  >
                    {submitting ? (
                      <Loader2 className="me-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="me-1.5 h-3.5 w-3.5" />
                    )}
                    {submitting
                      ? t("oioiTickets.submitting")
                      : t("oioiTickets.submitButton")}
                  </Button>
                </div>
              </div>
            </form>
          </section>
        ) : (
          /* 历史工单与站内信 */
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/[0.08] bg-white px-4 py-3 dark:border-white/[0.1] dark:bg-[#141414]">
              <div className="flex flex-wrap items-center gap-1.5">
                {(["all", "tickets", "broadcasts"] as const).map(
                  (filterKey) => (
                    <button
                      key={filterKey}
                      type="button"
                      onClick={() => setInboxFilter(filterKey)}
                      className={cn(
                        "rounded-full px-3 py-1 text-xs font-medium transition-colors",
                        inboxFilter === filterKey
                          ? "bg-[#0d0d0d] text-white dark:bg-white dark:text-[#0d0d0d]"
                          : "text-[#6e6e6e] hover:bg-black/[0.05] hover:text-[#0d0d0d] dark:text-[#999] dark:hover:bg-white/[0.08] dark:hover:text-white",
                      )}
                    >
                      {filterKey === "all"
                        ? t("oioiTickets.filterAll")
                        : filterKey === "tickets"
                          ? t("oioiTickets.filterTickets", {
                              count: inbox?.tickets.length ?? 0,
                            })
                          : t("oioiTickets.filterBroadcasts", {
                              count: noticeSectionCount,
                            })}
                    </button>
                  ),
                )}
              </div>

              {hasUnreadReadableMessages ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={markingRead}
                  onClick={() => void markAllRead(false)}
                  className="h-7 rounded-full px-3 text-xs"
                >
                  <CheckCheck className="me-1.5 h-3.5 w-3.5" />
                  {t("oioiTickets.markAllRead")}
                </Button>
              ) : null}
            </div>

            {/* 拼团邀请 */}
            {showBroadcasts && groupInvites.length > 0 ? (
              <div className="space-y-2.5" data-testid="tickets-group-invites">
                <h2 className="m-0 flex items-center gap-1.5 px-1 text-xs font-semibold text-rose-600 dark:text-rose-300">
                  <Users className="h-3.5 w-3.5" />
                  <span>{t("oioiTickets.groupInviteSectionTitle")}</span>
                </h2>
                {groupInvites.map((invite) => (
                  <article
                    key={invite.id}
                    className="rounded-2xl border border-rose-500/25 bg-rose-500/[0.05] p-4 dark:border-rose-400/25 dark:bg-rose-500/10"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="h-2 w-2 shrink-0 rounded-full bg-rose-500" />
                          <h3 className="m-0 text-sm font-semibold text-[#0d0d0d] dark:text-white">
                            {t("oioiAnnouncement.groupInviteTitle", {
                              leader:
                                invite.leaderDisplayName ||
                                `#${invite.leaderUserId}`,
                              plan: invite.planName,
                            })}
                          </h3>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[#6e6e6e] dark:text-[#b4b4b4]">
                          {invite.planSpec ? (
                            <span>{invite.planSpec}</span>
                          ) : null}
                          <span className="font-mono font-bold text-rose-600 dark:text-rose-300">
                            ¥{invite.groupAmount}
                          </span>
                          <span className="font-mono text-[11px] line-through opacity-75">
                            ¥{invite.originalAmount}
                          </span>
                        </div>
                        <div className="font-mono text-[11px] text-[#6e6e6e] dark:text-[#999]">
                          {invite.groupNo} ·{" "}
                          {formatDateTime(invite.expiresAt, dateLocale)}
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        className="shrink-0 rounded-full bg-rose-600 text-xs text-white hover:bg-rose-700"
                        onClick={() => handleOpenGroupInvite(invite)}
                      >
                        {t("oioiAnnouncement.groupInviteAccept", {
                          amount: invite.groupAmount,
                        })}
                      </Button>
                    </div>
                  </article>
                ))}
              </div>
            ) : null}

            {/* 拼团超时退费提醒 */}
            {showBroadcasts && groupExpiredNotices.length > 0 ? (
              <div className="space-y-2.5" data-testid="tickets-group-expired">
                <h2 className="m-0 flex items-center gap-1.5 px-1 text-xs font-semibold text-destructive">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>{t("oioiTickets.groupExpiredSectionTitle")}</span>
                </h2>
                {groupExpiredNotices.map((notice) => (
                  <article
                    key={notice.id}
                    className="rounded-2xl border border-destructive/25 bg-destructive/[0.05] p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <h3 className="m-0 text-sm font-semibold text-[#0d0d0d] dark:text-white">
                          {t("oioiAnnouncement.groupExpiredTitle", {
                            plan: notice.planName,
                          })}
                        </h3>
                        <p className="m-0 text-xs leading-relaxed text-[#404040] dark:text-[#d4d4d4]">
                          {t("oioiAnnouncement.groupExpiredDesc", {
                            paid: notice.groupAmount,
                            feePercent: formatFeePercent(notice.refundFeeBps),
                            refundable: notice.refundableAmount,
                          })}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={submittingRefundGroupNo === notice.groupNo}
                        onClick={() =>
                          void handleSubmitExpiredRefund(
                            notice.groupNo,
                            notice.id,
                          )
                        }
                        className="shrink-0 rounded-full text-xs"
                      >
                        {submittingRefundGroupNo === notice.groupNo ? (
                          <RefreshCw className="me-1.5 h-3.5 w-3.5 animate-spin" />
                        ) : null}
                        {t("oioiAnnouncement.groupExpiredSubmitRefund")}
                      </Button>
                    </div>
                  </article>
                ))}
              </div>
            ) : null}

            {/* 站内信 */}
            {showBroadcasts && (inbox?.broadcasts.length ?? 0) > 0 ? (
              <div className="space-y-2.5">
                <h2 className="m-0 flex items-center gap-1.5 px-1 text-xs font-semibold text-[#6e6e6e] dark:text-[#999]">
                  <Bell className="h-3.5 w-3.5" />
                  <span>{t("oioiTickets.broadcastSectionTitle")}</span>
                </h2>
                {inbox!.broadcasts.map((item) => (
                  <article
                    key={`br-${item.id}`}
                    className="rounded-2xl border border-black/[0.08] bg-white p-4 dark:border-white/[0.1] dark:bg-[#141414]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {item.unread ? (
                          <span className="h-2 w-2 shrink-0 rounded-full bg-red-500" />
                        ) : null}
                        <h3 className="m-0 text-sm font-semibold text-[#0d0d0d] dark:text-white">
                          {item.title}
                        </h3>
                      </div>
                      <span className="text-[11px] text-[#6e6e6e] dark:text-[#999]">
                        {formatDateTime(item.createdAt, dateLocale)}
                      </span>
                    </div>
                    <p className="mb-0 mt-2 whitespace-pre-wrap text-xs leading-relaxed text-[#404040] dark:text-[#d4d4d4]">
                      {item.content}
                    </p>
                  </article>
                ))}
              </div>
            ) : null}

            {/* 我的工单 */}
            {showTickets && (inbox?.tickets.length ?? 0) > 0 ? (
              <div className="space-y-2.5">
                <h2 className="m-0 flex items-center gap-1.5 px-1 text-xs font-semibold text-[#6e6e6e] dark:text-[#999]">
                  <Clock className="h-3.5 w-3.5" />
                  <span>{t("oioiTickets.ticketSectionTitle")}</span>
                </h2>
                {inbox!.tickets.map((tk) => (
                  <article
                    key={`tk-${tk.id}`}
                    className="rounded-2xl border border-black/[0.08] bg-white p-4 dark:border-white/[0.1] dark:bg-[#141414]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {tk.userUnread ? (
                          <span className="h-2 w-2 shrink-0 rounded-full bg-red-500" />
                        ) : null}
                        <span className="font-mono text-xs font-semibold text-[#0d0d0d] dark:text-white">
                          {tk.ticketNo}
                        </span>
                        <Badge variant="outline" className="text-[11px]">
                          {categoryLabel(tk.category)}
                        </Badge>
                        {renderStatusBadge(tk.status)}
                      </div>
                      <span className="text-[11px] text-[#6e6e6e] dark:text-[#999]">
                        {formatDateTime(tk.createdAt, dateLocale)}
                      </span>
                    </div>

                    <p className="mb-0 mt-2.5 whitespace-pre-wrap text-xs leading-relaxed text-[#171717] dark:text-[#e5e5e5]">
                      {tk.content}
                    </p>

                    {tk.adminReply?.trim() ? (
                      <div className="mt-3 rounded-xl border border-black/[0.06] bg-[#f9f9f8] p-3.5 dark:border-white/[0.08] dark:bg-[#1c1c1c]">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-[#0d0d0d] dark:text-white">
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {t("oioiTickets.officialReplyLabel")}
                          </span>
                          {tk.repliedAt ? (
                            <span className="font-normal text-[#6e6e6e] dark:text-[#999]">
                              {formatDateTime(tk.repliedAt, dateLocale)}
                            </span>
                          ) : null}
                        </div>
                        <p className="mb-0 mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-[#404040] dark:text-[#d4d4d4]">
                          {tk.adminReply}
                        </p>
                      </div>
                    ) : null}
                  </article>
                ))}
              </div>
            ) : null}

            {/* 空状态 */}
            {(!showBroadcasts || noticeSectionCount === 0) &&
            (!showTickets || (inbox?.tickets.length ?? 0) === 0) ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-3xl border border-black/[0.08] bg-white p-10 text-center dark:border-white/[0.1] dark:bg-[#141414]">
                <Inbox className="h-7 w-7 text-[#999]" />
                <div className="text-xs font-medium text-[#0d0d0d] dark:text-white">
                  {t("oioiTickets.emptyTitle")}
                </div>
                <p className="m-0 text-xs text-[#6e6e6e] dark:text-[#999]">
                  {t("oioiTickets.emptyDesc")}
                </p>
              </div>
            ) : null}
          </section>
        )}
      </div>

      <OiOiGroupBuyJoinDialog
        open={joinOpen}
        onOpenChange={setJoinOpen}
        target={joinTarget}
        onCompleted={() => {
          void loadInbox(true);
          onSubscriptionUpdated?.();
        }}
      />
    </div>
  );
}
