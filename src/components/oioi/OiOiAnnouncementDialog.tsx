import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { getVersion } from "@tauri-apps/api/app";
import {
  AlertTriangle,
  Clock,
  Megaphone,
  RefreshCw,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useNewLayoutNoticePending } from "@/components/shell/NewLayoutDialog";
import { resolveUiLang } from "@/components/oioi/subscriptionFormat";
import { OiOiGroupBuyAvatarPair } from "@/components/oioi/OiOiGroupBuyAvatarPair";
import {
  OiOiGroupBuyJoinDialog,
  type GroupBuyJoinTarget,
} from "@/components/oioi/OiOiGroupBuyJoinDialog";
import { toast } from "@/lib/toast";
import { sanitizeUpstreamBrandingText } from "@/utils/errorUtils";
import {
  oioiAccountApi,
  type OiOiBalanceSummary,
  type OiOiPortalBroadcast,
  type OiOiPortalExpiredGroupNotice,
  type OiOiPortalGroupInvite,
  type OiOiSubscriptionSummary,
} from "@/lib/api/oioiAccount";
import {
  markAnnouncementSeen,
  markGroupNoticeSeen,
  pickUnseenAnnouncement,
  pickUnseenExpiredGroupNotice,
  pickUnseenGroupInvite,
} from "@/lib/oioiAnnouncement";
import {
  PENDING_LEADER_GROUPS_EVENT,
  getActiveLeaderInviteDialogGroupNo,
  getPendingLeaderGroupBuyNos,
  hasCelebratedGroupBuy,
  markGroupBuyCelebrated,
  trackPendingLeaderGroupBuy,
  untrackPendingLeaderGroupBuy,
} from "@/lib/oioiGroupCelebration";
import { launchCelebrationFireworks } from "@/utils/celebrationFireworks";
import { useSettingsQuery } from "@/lib/query";
import {
  WHATS_NEW_ENTRIES,
  entriesSince,
  isNewerThanSeen,
} from "@/lib/whatsNew";

export const ANNOUNCEMENT_CHECK_INTERVAL_MS = 30 * 1000;
export const ANNOUNCEMENT_FOCUS_THROTTLE_MS = 5 * 1000;
export const LEADER_GROUP_POLL_INTERVAL_MS = 5 * 1000;

function formatAnnouncementTime(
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

export interface OiOiAnnouncementDialogProps {
  open: boolean;
  announcement: OiOiPortalBroadcast | null;
  onClose: () => void;
  onViewAll?: () => void;
}

export function OiOiAnnouncementDialog({
  open,
  announcement,
  onClose,
  onViewAll,
}: OiOiAnnouncementDialogProps) {
  const { t, i18n } = useTranslation();
  const uiLang = resolveUiLang(i18n.language);
  const dateLocale = uiLang === "en" ? "en-US" : "zh-CN";

  if (!announcement) return null;

  const title = announcement.title.trim() || t("oioiAnnouncement.defaultTitle");
  const formattedTime = formatAnnouncementTime(
    announcement.createdAt,
    dateLocale,
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        className="max-w-lg"
        zIndex="top"
        aria-describedby={undefined}
      >
        <DialogHeader className="gap-2.5 pb-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/12 px-2.5 py-1 text-[11px] font-semibold text-amber-700 dark:bg-amber-400/15 dark:text-amber-300">
              <Megaphone className="h-3.5 w-3.5" aria-hidden="true" />
              {t("oioiAnnouncement.badge")}
            </span>
            {formattedTime ? (
              <span className="text-[11px] tabular-nums text-fg-2">
                {formattedTime}
              </span>
            ) : null}
          </div>
          <DialogTitle className="leading-snug">{title}</DialogTitle>
        </DialogHeader>

        {/* 使用 flex-auto 而非 flex-1：DialogContent 为 h-fit，WebKit 下 flex-basis: 0% 会把正文高度压扁为 0 */}
        <div className="min-h-0 flex-auto overflow-y-auto px-6 py-3">
          <div className="rounded-2xl border border-black/[0.06] bg-subtle/60 p-4 dark:border-white/[0.08] dark:bg-white/[0.04]">
            <p className="m-0 whitespace-pre-wrap break-words text-sm leading-relaxed text-fg-1">
              {announcement.content}
            </p>
          </div>
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          {onViewAll ? (
            <Button variant="outline" onClick={onViewAll}>
              {t("oioiAnnouncement.viewAll")}
            </Button>
          ) : (
            <span />
          )}
          <Button onClick={onClose}>{t("oioiAnnouncement.confirm")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type ActivePopupSnapshot =
  | {
      kind: "broadcast";
      announcement: OiOiPortalBroadcast;
      origin: string;
      broadcasts: OiOiPortalBroadcast[];
    }
  | {
      kind: "group_invite";
      invite: OiOiPortalGroupInvite;
      origin: string;
    }
  | {
      kind: "group_expired";
      notice: OiOiPortalExpiredGroupNotice;
      origin: string;
    };

function formatFeePercent(bps?: number): string {
  const effective = typeof bps === "number" && bps > 0 ? bps : 500;
  return (effective / 100).toFixed(effective % 100 === 0 ? 0 : 1);
}

function formatDiscountLabel(bps: number | undefined, isEn: boolean): string {
  const effective = typeof bps === "number" && bps > 0 ? bps : 9000;
  if (isEn) {
    return `${Math.round((10000 - effective) / 100)}% Off`;
  }
  const zhe = effective / 1000;
  return `${Number.isInteger(zhe) ? zhe : zhe.toFixed(1)}折`;
}

export interface OiOiAnnouncementNoticeProps {
  enabled: boolean;
  originHint?: string;
  unreadPortalCount?: number;
  checkNonce?: number;
  onUnreadPortalCountChange?: (count: number) => void;
  onViewAllAnnouncements?: () => void;
  onSubscriptionUpdated?: (
    subscription?: OiOiSubscriptionSummary | null,
    balance?: OiOiBalanceSummary | null,
  ) => void;
  onOpenTickets?: () => void;
}

/**
 * 公告与定向拼团通知调度组件：
 * - 仅在已登录且启动期弹窗（首次欢迎 / 界面改版 / 更新摘要）均完成后拉取；
 * - 优先级：待接受拼团邀请 → 超时未成团退款提醒 → 最新系统广播（同一时间仅弹 1 个）；
 * - 关闭弹窗仅写本地 localStorage，绝不调用 markPortalInboxRead()。
 */
export function OiOiAnnouncementNotice({
  enabled,
  originHint,
  unreadPortalCount = 0,
  checkNonce = 0,
  onUnreadPortalCountChange,
  onViewAllAnnouncements,
  onSubscriptionUpdated,
  onOpenTickets,
}: OiOiAnnouncementNoticeProps) {
  const { t, i18n } = useTranslation();
  const uiLang = resolveUiLang(i18n.language);
  const dateLocale = uiLang === "en" ? "en-US" : "zh-CN";
  const { data: settings } = useSettingsQuery();
  const newLayoutPending = useNewLayoutNoticePending(settings);
  const { data: currentVersion, isLoading: versionLoading } = useQuery({
    queryKey: ["app-version"],
    queryFn: () => getVersion(),
    staleTime: Infinity,
  });

  const whatsNewPending = useMemo(() => {
    if (!currentVersion || !settings) return false;
    const seen = settings.whatsNewSeenVersion;
    return (
      isNewerThanSeen(currentVersion, seen) &&
      entriesSince(WHATS_NEW_ENTRIES, seen, currentVersion).length > 0
    );
  }, [currentVersion, settings]);

  const readyToCheck =
    enabled &&
    settings != null &&
    settings.firstRunNoticeConfirmed === true &&
    newLayoutPending === false &&
    !versionLoading &&
    !whatsNewPending;

  const [active, setActive] = useState<ActivePopupSnapshot | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [submittingRefund, setSubmittingRefund] = useState(false);
  const [joinTarget, setJoinTarget] = useState<GroupBuyJoinTarget | null>(null);
  const [joinOpen, setJoinOpen] = useState(false);

  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);
  const hasCheckedInitialRef = useRef(false);
  const lastCheckedAtRef = useRef(0);
  const lastUnreadSignalRef = useRef(unreadPortalCount);
  const lastCheckNonceRef = useRef(checkNonce);
  const dialogOpenRef = useRef(dialogOpen);
  dialogOpenRef.current = dialogOpen || joinOpen;
  const leaderGroupInFlightRef = useRef(false);
  const leaderGroupSeededRef = useRef(false);
  const onSubscriptionUpdatedRef = useRef(onSubscriptionUpdated);
  onSubscriptionUpdatedRef.current = onSubscriptionUpdated;
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const checkAnnouncements = useCallback(async () => {
    if (!mountedRef.current || inFlightRef.current || dialogOpenRef.current) {
      return;
    }
    inFlightRef.current = true;
    lastCheckedAtRef.current = Date.now();
    try {
      const inbox = await oioiAccountApi.getPortalInbox();
      if (!mountedRef.current) return;

      if (
        typeof inbox.unreadCount === "number" &&
        Number.isFinite(inbox.unreadCount)
      ) {
        // 先同步本地 ref 再通知父组件，避免 unreadPortalCount 回流触发二次请求
        lastUnreadSignalRef.current = inbox.unreadCount;
        onUnreadPortalCountChange?.(inbox.unreadCount);
      }

      if (dialogOpenRef.current) return;

      const effectiveOrigin = inbox.origin || originHint;
      const unseenInvite = pickUnseenGroupInvite(
        inbox.groupInvites ?? [],
        effectiveOrigin,
      );
      if (unseenInvite) {
        setActive({
          kind: "group_invite",
          invite: unseenInvite,
          origin: effectiveOrigin ?? "",
        });
        setDialogOpen(true);
        return;
      }

      const unseenExpired = pickUnseenExpiredGroupNotice(
        inbox.groupExpiredNotices ?? [],
        effectiveOrigin,
      );
      if (unseenExpired) {
        setActive({
          kind: "group_expired",
          notice: unseenExpired,
          origin: effectiveOrigin ?? "",
        });
        setDialogOpen(true);
        return;
      }

      const unseen = pickUnseenAnnouncement(
        inbox.broadcasts ?? [],
        effectiveOrigin,
      );
      if (unseen) {
        setActive({
          kind: "broadcast",
          announcement: unseen,
          origin: effectiveOrigin ?? "",
          broadcasts: inbox.broadcasts ?? [],
        });
        setDialogOpen(true);
      }
    } catch {
      // 网络或接口异常静默忽略，不弹 toast、不写本地缓存
    } finally {
      inFlightRef.current = false;
    }
  }, [onUnreadPortalCountChange, originHint]);

  // 登出或禁用时复位内部状态
  useEffect(() => {
    if (enabled) return;
    hasCheckedInitialRef.current = false;
    lastCheckedAtRef.current = 0;
    lastUnreadSignalRef.current = 0;
    setDialogOpen(false);
    setActive(null);
    setJoinOpen(false);
    setJoinTarget(null);
  }, [enabled]);

  // 触发点 1：首次就绪时检查一次
  useEffect(() => {
    if (!readyToCheck || hasCheckedInitialRef.current) return;
    hasCheckedInitialRef.current = true;
    void checkAnnouncements();
  }, [readyToCheck, checkAnnouncements]);

  // 触发点 2：会话运行期间未读数升高时立即检查
  useEffect(() => {
    const prev = lastUnreadSignalRef.current;
    lastUnreadSignalRef.current = unreadPortalCount;
    if (
      readyToCheck &&
      hasCheckedInitialRef.current &&
      unreadPortalCount > prev &&
      !dialogOpenRef.current
    ) {
      void checkAnnouncements();
    }
  }, [readyToCheck, unreadPortalCount, checkAnnouncements]);

  // 触发点 2.5：首页手动刷新等显式信号到来时立即检查（跳过节流）
  useEffect(() => {
    if (checkNonce <= 0 || checkNonce === lastCheckNonceRef.current) return;
    lastCheckNonceRef.current = checkNonce;
    if (readyToCheck && !dialogOpenRef.current) {
      void checkAnnouncements();
    }
  }, [readyToCheck, checkNonce, checkAnnouncements]);

  // 触发点 3：30 秒前台自动轮询 + 窗口切回前台 5 秒节流检查
  useEffect(() => {
    if (!readyToCheck) return;

    const maybeCheckWithThrottle = (throttleMs: number) => {
      if (
        dialogOpenRef.current ||
        document.visibilityState !== "visible" ||
        Date.now() - lastCheckedAtRef.current < throttleMs
      ) {
        return;
      }
      void checkAnnouncements();
    };

    const handleInterval = () => {
      maybeCheckWithThrottle(ANNOUNCEMENT_CHECK_INTERVAL_MS);
    };
    const handleFocus = () => {
      maybeCheckWithThrottle(ANNOUNCEMENT_FOCUS_THROTTLE_MS);
    };

    const timer = window.setInterval(
      handleInterval,
      ANNOUNCEMENT_CHECK_INTERVAL_MS,
    );
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleFocus);
    };
  }, [readyToCheck, checkAnnouncements]);

  // 团长后台成团庆祝监听：仅在存在进行中的团长拼团单时每 5 秒轮询一次（无待成团单时 0 额外请求）
  const checkLeaderGroupCompletions = useCallback(async () => {
    if (
      !mountedRef.current ||
      leaderGroupInFlightRef.current ||
      typeof oioiAccountApi.listGroupBuys !== "function"
    ) {
      return;
    }
    const isSeedRun = !leaderGroupSeededRef.current;
    const trackedBefore = getPendingLeaderGroupBuyNos();
    if (!isSeedRun && trackedBefore.length === 0) {
      return;
    }
    leaderGroupInFlightRef.current = true;
    try {
      const list = await oioiAccountApi.listGroupBuys();
      if (!mountedRef.current) return;
      leaderGroupSeededRef.current = true;
      const safeList = Array.isArray(list) ? list : [];
      const pendingSet = new Set(getPendingLeaderGroupBuyNos());
      const activeDialogGroupNo = getActiveLeaderInviteDialogGroupNo();
      let celebratedAny = false;
      for (const gb of safeList) {
        if (gb.myRole === "invitee") continue;
        if (gb.status === "awaiting_invite" || gb.status === "invited") {
          trackPendingLeaderGroupBuy(gb.groupNo);
        } else if (gb.status === "expired") {
          untrackPendingLeaderGroupBuy(gb.groupNo);
        } else if (
          !isSeedRun &&
          gb.status === "completed" &&
          pendingSet.has(gb.groupNo) &&
          !hasCelebratedGroupBuy(gb.groupNo) &&
          activeDialogGroupNo !== gb.groupNo
        ) {
          markGroupBuyCelebrated(gb.groupNo);
          launchCelebrationFireworks("group_done");
          toast.success(
            tRef.current("oioiAccount.groupLeaderCompletedBgToast", {
              plan: gb.planName,
            }),
          );
          celebratedAny = true;
        }
      }
      if (celebratedAny) {
        onSubscriptionUpdatedRef.current?.();
      }
    } catch {
      // ignore transient background group-buy list errors
    } finally {
      leaderGroupInFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!readyToCheck) return;
    if (!leaderGroupSeededRef.current) {
      void checkLeaderGroupCompletions();
    }
    let timer: number | null = null;

    const stopTimer = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };

    const syncTimer = () => {
      if (getPendingLeaderGroupBuyNos().length > 0) {
        if (timer === null) {
          timer = window.setInterval(() => {
            if (document.visibilityState === "visible") {
              void checkLeaderGroupCompletions();
            }
          }, LEADER_GROUP_POLL_INTERVAL_MS);
        }
      } else {
        stopTimer();
      }
    };

    const handleResume = () => {
      if (
        document.visibilityState === "visible" &&
        getPendingLeaderGroupBuyNos().length > 0
      ) {
        void checkLeaderGroupCompletions();
      }
    };

    syncTimer();
    window.addEventListener(PENDING_LEADER_GROUPS_EVENT, syncTimer);
    window.addEventListener("focus", handleResume);
    document.addEventListener("visibilitychange", handleResume);

    return () => {
      stopTimer();
      window.removeEventListener(PENDING_LEADER_GROUPS_EVENT, syncTimer);
      window.removeEventListener("focus", handleResume);
      document.removeEventListener("visibilitychange", handleResume);
    };
  }, [readyToCheck, checkNonce, checkLeaderGroupCompletions]);

  useEffect(() => {
    if (
      readyToCheck &&
      checkNonce > 0 &&
      getPendingLeaderGroupBuyNos().length > 0
    ) {
      void checkLeaderGroupCompletions();
    }
  }, [readyToCheck, checkNonce, checkLeaderGroupCompletions]);

  const dismissCurrent = useCallback(() => {
    if (active) {
      if (active.kind === "broadcast") {
        markAnnouncementSeen(
          active.origin,
          active.announcement,
          active.broadcasts,
        );
      } else if (active.kind === "group_invite") {
        markGroupNoticeSeen(active.origin, active.invite.id);
      } else {
        markGroupNoticeSeen(active.origin, active.notice.id);
      }
    }
    setDialogOpen(false);
  }, [active]);

  const handleViewAll = useCallback(() => {
    dismissCurrent();
    onViewAllAnnouncements?.();
  }, [dismissCurrent, onViewAllAnnouncements]);

  const handleAcceptInvite = useCallback(() => {
    if (!active || active.kind !== "group_invite") return;
    const inv = active.invite;
    markGroupNoticeSeen(active.origin, inv.id);
    setDialogOpen(false);
    setJoinTarget({
      groupNo: inv.groupNo,
      planName: inv.planName,
      planSpec: inv.planSpec,
      leaderDisplayName: inv.leaderDisplayName,
      groupAmount: inv.groupAmount,
      discountBps: inv.discountBps,
      refundFeeBps: inv.refundFeeBps,
      expiresAt: inv.expiresAt,
    });
    setJoinOpen(true);
  }, [active]);

  const handleSubmitExpiredRefund = useCallback(async () => {
    if (!active || active.kind !== "group_expired" || submittingRefund) return;
    setSubmittingRefund(true);
    try {
      const res = await oioiAccountApi.submitGroupBuyRefundTicket(
        active.notice.groupNo,
      );
      markGroupNoticeSeen(active.origin, active.notice.id);
      setDialogOpen(false);
      toast.success(
        t("oioiAccount.groupRefundTicketSubmittedToast", {
          ticketNo: res.ticket.ticketNo,
        }),
      );
      onOpenTickets?.();
    } catch (err) {
      const msg =
        err instanceof Error && err.message.trim()
          ? sanitizeUpstreamBrandingText(err.message)
          : t("oioiAccount.groupRefundTicketFailed");
      toast.error(msg);
    } finally {
      setSubmittingRefund(false);
    }
  }, [active, onOpenTickets, submittingRefund, t]);

  return (
    <>
      {active?.kind === "broadcast" ? (
        <OiOiAnnouncementDialog
          open={dialogOpen}
          announcement={active.announcement}
          onClose={dismissCurrent}
          onViewAll={onViewAllAnnouncements ? handleViewAll : undefined}
        />
      ) : null}

      {active?.kind === "group_invite" ? (
        <Dialog
          open={dialogOpen}
          onOpenChange={(next) => {
            if (!next) dismissCurrent();
          }}
        >
          <DialogContent
            className="max-w-lg"
            zIndex="top"
            aria-describedby={undefined}
          >
            <DialogHeader className="gap-2.5 pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/12 px-2.5 py-1 text-[11px] font-semibold text-rose-700 dark:bg-rose-400/15 dark:text-rose-300">
                  <Users className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("oioiAnnouncement.groupInviteBadge")}
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] tabular-nums text-fg-2">
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  {formatAnnouncementTime(active.invite.expiresAt, dateLocale)}
                </span>
              </div>
              <DialogTitle className="leading-snug">
                {t("oioiAnnouncement.groupInviteTitle", {
                  leader:
                    active.invite.leaderDisplayName ||
                    `#${active.invite.leaderUserId}`,
                  plan: active.invite.planName,
                })}
              </DialogTitle>
            </DialogHeader>

            <div className="min-h-0 flex-auto space-y-3 overflow-y-auto px-6 py-3">
              <div className="rounded-2xl border border-rose-500/20 bg-gradient-to-r from-rose-500/[0.07] via-orange-500/[0.04] to-amber-500/[0.06] px-4 py-3.5 dark:border-rose-400/20 dark:from-rose-500/[0.12] dark:to-amber-500/[0.08]">
                <OiOiGroupBuyAvatarPair
                  size="sm"
                  leaderName={
                    active.invite.leaderDisplayName ||
                    `#${active.invite.leaderUserId}`
                  }
                  leaderBadge={t("oioiAccount.groupSeatLeader")}
                  leaderStatus={t("oioiAccount.groupSeatPaid")}
                  leaderPaid
                  inviteeState="empty"
                  inviteeName={t("oioiAccount.groupSeatInvitee")}
                  inviteeBadge={t("oioiAccount.groupAvatarBadgeJoin")}
                  inviteeStatus={t("oioiAccount.groupSeatYouPaying")}
                  bridgeLabel={t("oioiAccount.groupStageNeedOneBadge")}
                  bridgeTone="rose"
                  emptySlotTestId="group-invite-notice-plus-slot"
                  emptySlotAriaLabel={t("oioiAccount.groupAvatarBadgeJoin")}
                  onEmptySlotClick={handleAcceptInvite}
                />
              </div>
              <div className="rounded-2xl border border-black/[0.06] bg-subtle/60 p-4 dark:border-white/[0.08] dark:bg-white/[0.04]">
                <div className="flex items-baseline justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-fg-1">
                      {active.invite.planName}
                    </div>
                    {active.invite.planSpec ? (
                      <div className="mt-1 text-xs text-fg-2">
                        {active.invite.planSpec}
                      </div>
                    ) : null}
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="font-mono text-xl font-bold text-rose-600 dark:text-rose-300">
                      ¥{active.invite.groupAmount}
                    </div>
                    <div className="font-mono text-[11px] text-fg-2 line-through">
                      ¥{active.invite.originalAmount}
                    </div>
                  </div>
                </div>
                <div className="mt-3 inline-flex items-center rounded-full bg-rose-500/12 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                  {t("oioiAnnouncement.groupInviteDiscountTag", {
                    discount: formatDiscountLabel(
                      active.invite.discountBps,
                      uiLang === "en",
                    ),
                  })}
                </div>
              </div>
              <p className="m-0 text-xs leading-relaxed text-fg-2">
                {t("oioiAnnouncement.groupInviteRuleTip", {
                  feePercent: formatFeePercent(active.invite.refundFeeBps),
                })}
              </p>
            </div>

            <DialogFooter className="gap-2 sm:justify-between">
              <Button variant="outline" onClick={dismissCurrent}>
                {t("oioiAnnouncement.groupInviteLater")}
              </Button>
              <Button onClick={handleAcceptInvite}>
                {t("oioiAnnouncement.groupInviteAccept", {
                  amount: active.invite.groupAmount,
                })}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}

      {active?.kind === "group_expired" ? (
        <Dialog
          open={dialogOpen}
          onOpenChange={(next) => {
            if (!next) dismissCurrent();
          }}
        >
          <DialogContent
            className="max-w-lg"
            zIndex="top"
            aria-describedby={undefined}
          >
            <DialogHeader className="gap-2.5 pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-destructive/12 px-2.5 py-1 text-[11px] font-semibold text-destructive">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("oioiAnnouncement.groupExpiredBadge")}
                </span>
                <span className="font-mono text-[11px] text-fg-2">
                  {active.notice.groupNo}
                </span>
              </div>
              <DialogTitle className="leading-snug">
                {t("oioiAnnouncement.groupExpiredTitle", {
                  plan: active.notice.planName,
                })}
              </DialogTitle>
            </DialogHeader>

            <div className="min-h-0 flex-auto space-y-3 overflow-y-auto px-6 py-3">
              <div className="rounded-2xl border border-destructive/20 bg-destructive/[0.05] p-4 text-sm text-fg-1">
                <p className="m-0 leading-relaxed">
                  {t("oioiAnnouncement.groupExpiredDesc", {
                    paid: active.notice.groupAmount,
                    feePercent: formatFeePercent(active.notice.refundFeeBps),
                    refundable: active.notice.refundableAmount,
                  })}
                </p>
              </div>
            </div>

            <DialogFooter className="gap-2 sm:justify-between">
              <Button variant="outline" onClick={dismissCurrent}>
                {t("oioiAnnouncement.groupExpiredLater")}
              </Button>
              <Button
                disabled={submittingRefund}
                onClick={() => void handleSubmitExpiredRefund()}
              >
                {submittingRefund ? (
                  <RefreshCw className="me-1.5 h-3.5 w-3.5 animate-spin" />
                ) : null}
                {t("oioiAnnouncement.groupExpiredSubmitRefund")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}

      <OiOiGroupBuyJoinDialog
        open={joinOpen}
        onOpenChange={setJoinOpen}
        target={joinTarget}
        onCompleted={(sub, bal) => {
          onSubscriptionUpdated?.(sub, bal);
        }}
      />
    </>
  );
}
