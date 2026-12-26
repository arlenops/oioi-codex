import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CreditCard,
  RefreshCw,
  Search,
  Send,
  Ticket,
  UserCheck,
  Users,
  X,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { OiOiGroupBuyAvatarPair } from "@/components/oioi/OiOiGroupBuyAvatarPair";
import {
  getPendingLeaderGroupBuyNos,
  hasCelebratedGroupBuy,
  markGroupBuyCelebrated,
  setActiveLeaderInviteDialogGroupNo,
  trackPendingLeaderGroupBuy,
  untrackPendingLeaderGroupBuy,
} from "@/lib/oioiGroupCelebration";
import { toast } from "@/lib/toast";
import { launchCelebrationFireworks } from "@/utils/celebrationFireworks";
import { sanitizeUpstreamBrandingText } from "@/utils/errorUtils";
import {
  oioiAccountApi,
  type OiOiGroupBuyUserSummary,
  type OiOiGroupBuyView,
} from "@/lib/api/oioiAccount";
import { cn } from "@/lib/utils";

const GROUP_POLL_INTERVAL_MS = 3000;
const GROUP_COMPLETE_RETURN_HOME_DELAY_MS = 1000;
export const GROUP_LOOKUP_DEBOUNCE_MS = 400;
export const GROUP_RESEND_COOLDOWN_SECONDS = 10;

export interface OiOiGroupBuyInviteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groupBuy: OiOiGroupBuyView | null;
  onGroupBuyUpdated?: (next: OiOiGroupBuyView) => void;
  onCompletedReturnHome?: (next: OiOiGroupBuyView) => void;
  onResumeLeaderPay?: (groupBuy: OiOiGroupBuyView) => Promise<void> | void;
  onOpenTickets?: () => void;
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

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function formatFeePercent(bps?: number): string {
  const effective = typeof bps === "number" && bps > 0 ? bps : 500;
  return (effective / 100).toFixed(effective % 100 === 0 ? 0 : 1);
}

export function OiOiGroupBuyInviteDialog({
  open,
  onOpenChange,
  groupBuy,
  onGroupBuyUpdated,
  onCompletedReturnHome,
  onResumeLeaderPay,
  onOpenTickets,
}: OiOiGroupBuyInviteDialogProps) {
  const { t } = useTranslation();
  const [current, setCurrent] = useState<OiOiGroupBuyView | null>(groupBuy);
  const [query, setQuery] = useState("");
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupResult, setLookupResult] =
    useState<OiOiGroupBuyUserSummary | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [resendingInvite, setResendingInvite] = useState(false);
  const [resumingPay, setResumingPay] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [resendCooldownSec, setResendCooldownSec] = useState(0);
  const [showChangeInvitee, setShowChangeInvitee] = useState(false);
  const [refundNote, setRefundNote] = useState("");
  const [submittingRefund, setSubmittingRefund] = useState(false);
  const [refreshingProgress, setRefreshingProgress] = useState(false);
  const [returningHome, setReturningHome] = useState(false);
  const [countdownSeconds, setCountdownSeconds] = useState(0);
  const prevStatusRef = useRef<string | null>(null);
  const celebratedGroupsRef = useRef<Set<string>>(new Set());
  const returnHomeTimerRef = useRef<number | null>(null);
  const pendingReturnHomeRef = useRef<OiOiGroupBuyView | null>(null);
  const lookupTimerRef = useRef<number | null>(null);
  const lookupSeqRef = useRef(0);
  const lookupInputRef = useRef<HTMLInputElement | null>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const onCompletedReturnHomeRef = useRef(onCompletedReturnHome);
  onCompletedReturnHomeRef.current = onCompletedReturnHome;

  const clearLookupTimer = useCallback(() => {
    if (lookupTimerRef.current !== null) {
      window.clearTimeout(lookupTimerRef.current);
      lookupTimerRef.current = null;
    }
  }, []);

  const clearReturnHomeTimer = useCallback(() => {
    if (returnHomeTimerRef.current !== null) {
      window.clearTimeout(returnHomeTimerRef.current);
      returnHomeTimerRef.current = null;
    }
  }, []);

  const flushReturnHome = useCallback(
    (fallback?: OiOiGroupBuyView) => {
      clearReturnHomeTimer();
      const targetGroup = pendingReturnHomeRef.current ?? fallback ?? null;
      if (!targetGroup || !pendingReturnHomeRef.current) return;
      pendingReturnHomeRef.current = null;
      setReturningHome(false);
      onOpenChangeRef.current(false);
      onCompletedReturnHomeRef.current?.(targetGroup);
      launchCelebrationFireworks("group_done");
    },
    [clearReturnHomeTimer],
  );

  useEffect(() => {
    return () => {
      clearReturnHomeTimer();
      clearLookupTimer();
      lookupSeqRef.current += 1;
    };
  }, [clearLookupTimer, clearReturnHomeTimer]);

  useEffect(() => {
    clearReturnHomeTimer();
    clearLookupTimer();
    lookupSeqRef.current += 1;
    pendingReturnHomeRef.current = null;
    setReturningHome(false);
    setCurrent(groupBuy);
    prevStatusRef.current = groupBuy?.status ?? null;
    setLookingUp(false);
    setLookupResult(null);
    setLookupError(null);
    setQuery("");
    setResendingInvite(false);
    setResumingPay(false);
    setCancelling(false);
    setResendCooldownSec(0);
    setShowChangeInvitee(false);
    setRefundNote("");
  }, [clearLookupTimer, clearReturnHomeTimer, groupBuy?.groupNo, open]);

  useEffect(() => {
    if (!open || !groupBuy || groupBuy.myRole === "invitee") {
      return;
    }
    const gno = groupBuy.groupNo;
    if (
      groupBuy.status === "awaiting_invite" ||
      groupBuy.status === "invited"
    ) {
      trackPendingLeaderGroupBuy(gno);
      setActiveLeaderInviteDialogGroupNo(gno);
      return () => {
        setActiveLeaderInviteDialogGroupNo(null);
      };
    }
    if (groupBuy.status === "expired") {
      untrackPendingLeaderGroupBuy(gno);
    }
  }, [open, groupBuy?.groupNo, groupBuy?.status, groupBuy?.myRole]);

  useEffect(() => {
    if (!open || resendCooldownSec <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldownSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open, resendCooldownSec > 0]);

  useEffect(() => {
    if (groupBuy && current && groupBuy.groupNo === current.groupNo) {
      setCurrent(groupBuy);
    }
  }, [groupBuy]);

  const computeRemaining = useCallback(
    (gb: OiOiGroupBuyView | null): number => {
      if (!gb) return 0;
      if (gb.expiresAt) {
        const targetMs = Date.parse(gb.expiresAt);
        if (Number.isFinite(targetMs)) {
          return Math.max(0, Math.floor((targetMs - Date.now()) / 1000));
        }
      }
      return Math.max(0, Math.floor(gb.remainingSeconds ?? 0));
    },
    [],
  );

  useEffect(() => {
    if (!open || !current) return;
    setCountdownSeconds(computeRemaining(current));
    if (current.status !== "awaiting_invite" && current.status !== "invited") {
      return;
    }
    const tick = window.setInterval(() => {
      setCountdownSeconds(computeRemaining(current));
    }, 1000);
    return () => window.clearInterval(tick);
  }, [open, current, computeRemaining]);

  const applyUpdate = useCallback(
    (next: OiOiGroupBuyView) => {
      const prevStatus = prevStatusRef.current;
      prevStatusRef.current = next.status;
      setCurrent(next);
      onGroupBuyUpdated?.(next);
      if (next.myRole !== "invitee") {
        if (next.status === "awaiting_invite" || next.status === "invited") {
          trackPendingLeaderGroupBuy(next.groupNo);
        } else if (next.status === "expired") {
          untrackPendingLeaderGroupBuy(next.groupNo);
        }
      }
      const transitionedToCompleted =
        prevStatus && prevStatus !== "completed" && next.status === "completed";
      const pendingLeaderJustCompleted =
        next.myRole !== "invitee" &&
        next.status === "completed" &&
        getPendingLeaderGroupBuyNos().includes(next.groupNo);
      if (
        (transitionedToCompleted || pendingLeaderJustCompleted) &&
        !celebratedGroupsRef.current.has(next.groupNo) &&
        !hasCelebratedGroupBuy(next.groupNo)
      ) {
        celebratedGroupsRef.current.add(next.groupNo);
        markGroupBuyCelebrated(next.groupNo);
        pendingReturnHomeRef.current = next;
        setReturningHome(true);
        // 检测到成团立即释放礼花，避免等 1s 或用户提前关闭时完全无感
        launchCelebrationFireworks("group_done");
        toast.success(t("oioiAccount.groupCompletedReturningHomeToast"));
        clearReturnHomeTimer();
        returnHomeTimerRef.current = window.setTimeout(() => {
          flushReturnHome(next);
        }, GROUP_COMPLETE_RETURN_HOME_DELAY_MS);
      }
    },
    [clearReturnHomeTimer, flushReturnHome, onGroupBuyUpdated, t],
  );

  const applyUpdateRef = useRef(applyUpdate);
  applyUpdateRef.current = applyUpdate;

  // 若打开时该团长单已处于 pending 且恰好已成团，则立刻补放庆祝烟花与回首页刷新
  useEffect(() => {
    if (!open || !current) return;
    if (
      current.myRole !== "invitee" &&
      current.status === "completed" &&
      getPendingLeaderGroupBuyNos().includes(current.groupNo) &&
      !hasCelebratedGroupBuy(current.groupNo)
    ) {
      applyUpdateRef.current(current);
    }
  }, [open, current?.groupNo, current?.status, current?.myRole]);

  // Poll every 3s while waiting for friend payment, and immediately on window resume.
  useEffect(() => {
    if (!open || !current) return;
    if (current.status !== "invited" && current.status !== "awaiting_invite") {
      return;
    }
    const groupNo = current.groupNo;
    let cancelled = false;
    let inFlight = false;

    const runPoll = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const next = await oioiAccountApi.getGroupBuy(groupNo);
        if (cancelled) return;
        applyUpdateRef.current(next);
        if (next.status === "completed" || next.status === "expired") {
          window.clearInterval(timer);
        }
      } catch {
        // ignore transient poll errors
      } finally {
        inFlight = false;
      }
    };

    // Sync immediately when opening instead of waiting for the first interval tick.
    void runPoll();

    const timer = window.setInterval(() => {
      void runPoll();
    }, GROUP_POLL_INTERVAL_MS);

    const handleResume = () => {
      if (document.visibilityState === "visible") {
        void runPoll();
      }
    };

    window.addEventListener("focus", handleResume);
    document.addEventListener("visibilitychange", handleResume);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", handleResume);
      document.removeEventListener("visibilitychange", handleResume);
    };
  }, [open, current?.groupNo, current?.status]);

  const handleRefreshProgress = async () => {
    if (!current || refreshingProgress) return;
    setRefreshingProgress(true);
    try {
      const next = await oioiAccountApi.getGroupBuy(current.groupNo);
      applyUpdateRef.current(next);
    } catch (err) {
      toast.error(errMsg(err, t("oioiAccount.statusRefreshFailed")));
    } finally {
      setRefreshingProgress(false);
    }
  };

  const isLeader = current ? current.myRole !== "invitee" : false;
  const isPendingLeaderPay = current?.status === "pending_leader_pay";
  const isCancelled = current?.status === "cancelled";
  const isCompleted = current?.status === "completed";
  const isExpired = current?.status === "expired";
  const isInvited = current?.status === "invited";
  const inviteeAlreadyPaid = current?.inviteePayStatus === "paid";
  const canEditInvite = Boolean(
    current &&
      isLeader &&
      (current.status === "awaiting_invite" ||
        (isInvited && !inviteeAlreadyPaid && showChangeInvitee)),
  );
  const canResendInvite = Boolean(
    current &&
      isLeader &&
      isInvited &&
      !inviteeAlreadyPaid &&
      current.inviteeUserId,
  );

  const runLookup = useCallback(
    async (rawQuery: string, options?: { showEmptyError?: boolean }) => {
      clearLookupTimer();
      const trimmed = rawQuery.trim();
      if (!trimmed) {
        lookupSeqRef.current += 1;
        setLookingUp(false);
        setLookupResult(null);
        setLookupError(
          options?.showEmptyError
            ? t("oioiAccount.groupLookupEmptyError")
            : null,
        );
        return;
      }
      const seq = ++lookupSeqRef.current;
      setLookingUp(true);
      setLookupError(null);
      setLookupResult(null);
      try {
        const user = await oioiAccountApi.lookupGroupBuyUser(trimmed);
        if (seq !== lookupSeqRef.current) return;
        setLookupResult(user);
      } catch (err) {
        if (seq !== lookupSeqRef.current) return;
        setLookupError(errMsg(err, t("oioiAccount.groupLookupFailed")));
      } finally {
        if (seq === lookupSeqRef.current) {
          setLookingUp(false);
        }
      }
    },
    [clearLookupTimer, t],
  );

  useEffect(() => {
    clearLookupTimer();
    if (!open || !canEditInvite) return;
    if (!query.trim()) {
      lookupSeqRef.current += 1;
      setLookingUp(false);
      setLookupResult(null);
      setLookupError(null);
      return;
    }
    lookupTimerRef.current = window.setTimeout(() => {
      lookupTimerRef.current = null;
      void runLookup(query, { showEmptyError: false });
    }, GROUP_LOOKUP_DEBOUNCE_MS);
    return () => {
      clearLookupTimer();
    };
  }, [open, canEditInvite, query, clearLookupTimer, runLookup]);

  const handleLookup = () => {
    void runLookup(query, { showEmptyError: true });
  };

  const handleSendInvite = async () => {
    if (!current || !lookupResult || inviting) return;
    setInviting(true);
    try {
      const res = await oioiAccountApi.inviteGroupBuyUser(
        current.groupNo,
        lookupResult.userId,
      );
      clearLookupTimer();
      lookupSeqRef.current += 1;
      applyUpdate(res.groupBuy);
      setLookingUp(false);
      setLookupResult(null);
      setLookupError(null);
      setQuery("");
      setShowChangeInvitee(false);
      toast.success(
        t("oioiAccount.groupInviteSentToast", {
          user: res.invitee.displayName,
        }),
      );
    } catch (err) {
      toast.error(errMsg(err, t("oioiAccount.groupInviteSendFailed")));
    } finally {
      setInviting(false);
    }
  };

  const handleResendInvite = async () => {
    if (
      !current ||
      !current.inviteeUserId ||
      resendingInvite ||
      inviting ||
      resendCooldownSec > 0
    ) {
      return;
    }
    setResendingInvite(true);
    try {
      const res = await oioiAccountApi.inviteGroupBuyUser(
        current.groupNo,
        current.inviteeUserId,
      );
      applyUpdate(res.groupBuy);
      setResendCooldownSec(GROUP_RESEND_COOLDOWN_SECONDS);
      toast.success(
        t("oioiAccount.groupInviteResentToast", {
          user:
            res.invitee.displayName ||
            current.inviteeDisplayName ||
            `#${current.inviteeUserId}`,
        }),
      );
    } catch (err) {
      toast.error(errMsg(err, t("oioiAccount.groupInviteSendFailed")));
      void oioiAccountApi
        .getGroupBuy(current.groupNo)
        .then((next) => applyUpdateRef.current(next))
        .catch(() => undefined);
    } finally {
      setResendingInvite(false);
    }
  };

  const handleResumeLeaderPay = async () => {
    if (!current || resumingPay || cancelling || !onResumeLeaderPay) return;
    setResumingPay(true);
    try {
      await onResumeLeaderPay(current);
    } catch (err) {
      toast.error(errMsg(err, t("oioiAccount.groupResumePayFailed")));
    } finally {
      setResumingPay(false);
    }
  };

  const handleCancelGroupBuy = async () => {
    if (!current || cancelling || resumingPay) return;
    setCancelling(true);
    try {
      const next = await oioiAccountApi.cancelGroupBuy(current.groupNo);
      applyUpdate(next);
      toast.success(t("oioiAccount.groupCancelledToast"));
    } catch (err) {
      toast.error(errMsg(err, t("oioiAccount.groupCancelFailed")));
      void oioiAccountApi
        .getGroupBuy(current.groupNo)
        .then((next) => applyUpdateRef.current(next))
        .catch(() => undefined);
    } finally {
      setCancelling(false);
    }
  };

  const handleSubmitRefund = async () => {
    if (!current || submittingRefund) return;
    setSubmittingRefund(true);
    try {
      const res = await oioiAccountApi.submitGroupBuyRefundTicket(
        current.groupNo,
        refundNote,
      );
      applyUpdate(res.groupBuy);
      toast.success(
        t("oioiAccount.groupRefundTicketSubmittedToast", {
          ticketNo: res.ticket.ticketNo,
        }),
      );
    } catch (err) {
      toast.error(errMsg(err, t("oioiAccount.groupRefundTicketFailed")));
    } finally {
      setSubmittingRefund(false);
    }
  };

  if (!current) return null;

  const feePercent = formatFeePercent(current.refundFeeBps);
  const expireHours = current.expireHours || 24;

  const handleDialogOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && pendingReturnHomeRef.current) {
      flushReturnHome(pendingReturnHomeRef.current);
      return;
    }
    onOpenChange(nextOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleDialogOpenChange}>
      <DialogContent
        className="apple-modal flex max-h-[90vh] w-[calc(100%-32px)] max-w-[860px] flex-col gap-0 overflow-hidden rounded-[26px] border-0 p-0 shadow-2xl [&>button]:hidden"
        zIndex="top"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-black/[0.06] px-6 py-4 dark:border-white/[0.08]">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/12 text-rose-600 dark:bg-rose-400/15 dark:text-rose-300">
              <Users className="h-4.5 w-4.5" />
            </span>
            <div className="min-w-0">
              <DialogTitle className="truncate text-base font-bold text-[#1d1d1f] dark:text-white">
                {t("oioiAccount.groupDialogTitle")}
              </DialogTitle>
              <DialogDescription className="truncate font-mono text-[11px] text-[#86868b]">
                {current.groupNo} · {current.planName}
              </DialogDescription>
            </div>
          </div>

          <button
            type="button"
            aria-label={t("oioiAccount.subCloseAriaLabel")}
            onClick={() => handleDialogOpenChange(false)}
            className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-black/[0.05] text-[#555] hover:bg-black/[0.09] dark:bg-white/10 dark:text-[#ccc]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-auto overflow-y-auto px-5 py-4 sm:px-6 sm:py-5">
          <div className="apple-inner-card grid grid-cols-1 overflow-hidden rounded-[22px] border border-black/[0.06] dark:border-white/[0.08] md:grid-cols-[1.04fr_0.96fr]">
            {/* Left Pane: 2-Seat Avatar Progress Stage + Group Rule Notice */}
            <div
              data-testid="group-invite-left-pane"
              className="flex flex-col justify-between gap-4 border-b border-black/[0.06] bg-white/55 p-5 dark:border-white/[0.08] dark:bg-white/[0.03] md:border-b-0 md:border-e sm:p-6"
            >
              {/* 2-Seat Avatar Stage (PDD-style circular avatars + dashed plus slot) */}
              <div
                data-testid="group-buy-avatar-stage"
                className="flex flex-1 flex-col justify-center rounded-2xl border border-black/[0.06] bg-white/80 px-4 py-5 dark:border-white/[0.08] dark:bg-white/[0.04]"
              >
                <div
                  className={cn(
                    "mb-4 text-center text-xs font-bold",
                    isCompleted
                      ? "text-emerald-700 dark:text-emerald-300"
                      : isExpired || isCancelled
                        ? "text-[#6e6e73] dark:text-[#a1a1a6]"
                        : isPendingLeaderPay
                          ? "text-amber-700 dark:text-amber-300"
                          : "text-[#1d1d1f] dark:text-white",
                  )}
                >
                  {isCompleted
                    ? t("oioiAccount.groupStageHeadlineCompleted")
                    : isCancelled
                      ? t("oioiAccount.groupStageHeadlineCancelled")
                      : isExpired
                        ? t("oioiAccount.groupStageHeadlineExpired")
                        : isPendingLeaderPay
                          ? t("oioiAccount.groupStageHeadlinePendingPay")
                          : isInvited
                            ? t("oioiAccount.groupStageHeadlineInvited")
                            : t("oioiAccount.groupStageHeadlineAwaiting")}
                </div>

                <OiOiGroupBuyAvatarPair
                  size="md"
                  leaderName={
                    current.leaderDisplayName || `#${current.leaderUserId}`
                  }
                  leaderBadge={t("oioiAccount.groupSeatLeader")}
                  leaderStatus={
                    isPendingLeaderPay
                      ? t("oioiAccount.groupSeatYouPaying")
                      : isCancelled
                        ? t("oioiAccount.groupSeatCancelled")
                        : t("oioiAccount.groupSeatPaid")
                  }
                  leaderPaid={!isPendingLeaderPay && !isCancelled}
                  inviteeState={
                    isCompleted
                      ? "paid"
                      : isExpired || isCancelled
                        ? "expired"
                        : isInvited
                          ? "invited"
                          : "empty"
                  }
                  inviteeName={
                    current.inviteeUserId
                      ? current.inviteeDisplayName ||
                        `#${current.inviteeUserId}`
                      : t("oioiAccount.groupSeatEmptyTitle")
                  }
                  inviteeBadge={
                    isCompleted
                      ? t("oioiAccount.groupAvatarBadgeMember")
                      : isCancelled
                        ? t("oioiAccount.groupStageCancelledBadge")
                        : isExpired
                          ? t("oioiAccount.groupStageExpiredBadge")
                          : isInvited
                            ? t("oioiAccount.groupAvatarBadgePendingPay")
                            : t("oioiAccount.groupAvatarBadgeInvite")
                  }
                  inviteeStatus={
                    isCompleted
                      ? t("oioiAccount.groupSeatPaid")
                      : isCancelled
                        ? t("oioiAccount.groupSeatCancelled")
                        : isExpired
                          ? t("oioiAccount.groupSeatExpired")
                          : isPendingLeaderPay
                            ? t("oioiAccount.groupSeatWaitingInvite")
                            : isInvited
                              ? t("oioiAccount.groupSeatInvitedPending")
                              : t("oioiAccount.groupSeatClickPlusHint")
                  }
                  bridgeLabel={
                    isCompleted
                      ? t("oioiAccount.groupStageCompletedBadge")
                      : isCancelled
                        ? t("oioiAccount.groupStageCancelledBadge")
                        : isExpired
                          ? t("oioiAccount.groupStageExpiredBadge")
                          : isPendingLeaderPay
                            ? t("oioiAccount.groupStagePendingPayBadge")
                            : t("oioiAccount.groupStageNeedOneBadge")
                  }
                  bridgeTone={
                    isCompleted
                      ? "emerald"
                      : isExpired || isCancelled
                        ? "muted"
                        : "rose"
                  }
                  emptySlotTestId="group-invite-plus-slot"
                  emptySlotAriaLabel={t("oioiAccount.groupSeatEmptyTitle")}
                  onEmptySlotClick={
                    canEditInvite
                      ? () => {
                          lookupInputRef.current?.focus();
                        }
                      : undefined
                  }
                  inviteeFooter={
                    canResendInvite ? (
                      <button
                        type="button"
                        disabled={
                          resendingInvite || inviting || resendCooldownSec > 0
                        }
                        onClick={() => void handleResendInvite()}
                        className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border border-rose-500/30 bg-rose-500/[0.08] px-2.5 text-[11px] font-medium text-rose-600 transition-colors hover:bg-rose-500/[0.14] disabled:cursor-not-allowed disabled:opacity-55 dark:border-rose-400/30 dark:bg-rose-400/[0.12] dark:text-rose-300 dark:hover:bg-rose-400/[0.2]"
                      >
                        {resendingInvite ? (
                          <RefreshCw className="h-3 w-3 animate-spin" />
                        ) : (
                          <Send className="h-3 w-3" />
                        )}
                        <span>
                          {resendCooldownSec > 0
                            ? t("oioiAccount.groupResendInviteCooldown", {
                                seconds: resendCooldownSec,
                              })
                            : t("oioiAccount.groupResendInviteBtn")}
                        </span>
                      </button>
                    ) : undefined
                  }
                />
              </div>

              {/* Refund & Fee Rule Notice */}
              <div className="rounded-2xl border border-amber-500/25 bg-amber-500/[0.07] px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-900 dark:text-amber-200/90">
                {t("oioiAccount.groupRefundRuleHint", {
                  hours: expireHours,
                  feePercent,
                })}
              </div>
            </div>

            {/* Right Pane: Price + Countdown Strip & Invite / Progress Actions */}
            <div
              data-testid="group-invite-right-pane"
              className="flex flex-col gap-4 bg-white/80 p-5 dark:bg-transparent sm:p-6"
            >
              {/* Price + Countdown Strip */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/20 bg-gradient-to-r from-rose-500/[0.08] via-orange-500/[0.05] to-amber-500/[0.07] px-4 py-3 dark:border-rose-400/20 dark:from-rose-500/[0.14] dark:via-orange-500/[0.08] dark:to-amber-500/[0.1]">
                <div>
                  <div className="text-[11px] font-medium text-rose-700/80 dark:text-rose-200/80">
                    {t("oioiAccount.groupPriceLabel")}
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span className="font-mono text-xl font-bold text-rose-600 dark:text-rose-300">
                      ¥{current.groupAmount}
                    </span>
                    <span className="font-mono text-xs text-[#86868b] line-through">
                      ¥{current.originalAmount}
                    </span>
                  </div>
                </div>

                {isCompleted ? (
                  <Badge className="rounded-full bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300">
                    <CheckCircle2 className="me-1 h-3 w-3" />
                    {t("oioiAccount.groupStatusCompleted")}
                  </Badge>
                ) : isCancelled ? (
                  <Badge
                    variant="secondary"
                    className="rounded-full text-[11px]"
                  >
                    <XCircle className="me-1 h-3 w-3" />
                    {t("oioiAccount.groupStatusCancelled")}
                  </Badge>
                ) : isExpired ? (
                  <Badge
                    variant="destructive"
                    className="rounded-full text-[11px]"
                  >
                    <AlertTriangle className="me-1 h-3 w-3" />
                    {t("oioiAccount.groupStatusExpired")}
                  </Badge>
                ) : isPendingLeaderPay ? (
                  <Badge className="rounded-full bg-amber-500/15 text-amber-700 hover:bg-amber-500/15 dark:text-amber-300">
                    <Clock className="me-1 h-3 w-3" />
                    {t("oioiAccount.groupStatusPendingPay")}
                  </Badge>
                ) : (
                  <div className="text-right">
                    <div className="text-[10px] text-[#86868b]">
                      {t("oioiAccount.groupCountdownLabel")}
                    </div>
                    <div className="inline-flex items-center gap-1 font-mono text-sm font-bold text-amber-600 dark:text-amber-300">
                      <Clock className="h-3.5 w-3.5" />
                      <span>{formatCountdown(countdownSeconds)}</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Action / State Area */}
              <div className="flex flex-1 flex-col justify-center gap-3">
                {/* State: Pending Leader Payment */}
                {isPendingLeaderPay && isLeader ? (
                  <div
                    data-testid="group-pending-leader-pay-card"
                    className="space-y-3 rounded-2xl border border-amber-500/25 bg-amber-500/[0.06] p-4 dark:border-amber-400/25 dark:bg-amber-500/[0.08]"
                  >
                    <div>
                      <div className="text-sm font-bold text-[#1d1d1f] dark:text-white">
                        {t("oioiAccount.groupPendingLeaderPayTitle")}
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[#6e6e73] dark:text-[#a1a1a6]">
                        {t("oioiAccount.groupPendingLeaderPayDesc", {
                          hours: expireHours,
                        })}
                      </p>
                    </div>
                    <div className="flex flex-col gap-2.5 pt-1 sm:flex-row">
                      <Button
                        type="button"
                        className="flex-1 rounded-full"
                        disabled={
                          resumingPay ||
                          cancelling ||
                          !onResumeLeaderPay ||
                          !current.leaderOrderNo
                        }
                        onClick={() => void handleResumeLeaderPay()}
                      >
                        {resumingPay ? (
                          <RefreshCw className="me-1.5 h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CreditCard className="me-1.5 h-3.5 w-3.5" />
                        )}
                        {t("oioiAccount.groupPayOpenBtn")}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        className="flex-1 rounded-full border-black/[0.12] hover:border-rose-500/40 hover:bg-rose-500/[0.06] hover:text-rose-600 dark:border-white/[0.14] dark:hover:border-rose-400/40 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
                        disabled={cancelling || resumingPay}
                        onClick={() => void handleCancelGroupBuy()}
                      >
                        {cancelling ? (
                          <RefreshCw className="me-1.5 h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <XCircle className="me-1.5 h-3.5 w-3.5" />
                        )}
                        {t("oioiAccount.groupCancelBtn")}
                      </Button>
                    </div>
                  </div>
                ) : null}

                {/* State: Cancelled */}
                {isCancelled ? (
                  <div
                    data-testid="group-cancelled-card"
                    className="rounded-2xl border border-black/[0.08] bg-black/[0.03] p-4 text-center dark:border-white/[0.1] dark:bg-white/[0.04]"
                  >
                    <div className="text-sm font-bold text-[#1d1d1f] dark:text-white">
                      {t("oioiAccount.groupCancelledTitle")}
                    </div>
                    <p className="mt-1 text-xs text-[#6e6e73] dark:text-[#a1a1a6]">
                      {t("oioiAccount.groupCancelledDesc")}
                    </p>
                  </div>
                ) : null}

                {/* State: Completed */}
                {isCompleted ? (
                  <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/10 p-4 text-center">
                    <div className="text-sm font-bold text-emerald-800 dark:text-emerald-200">
                      {t("oioiAccount.groupCompletedTitle")}
                    </div>
                    <p className="mt-1 inline-flex items-center justify-center gap-1.5 text-xs text-emerald-700/85 dark:text-emerald-300/85">
                      {returningHome ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      ) : null}
                      <span>
                        {returningHome
                          ? t("oioiAccount.groupCompletedReturningHomeDesc")
                          : t("oioiAccount.groupCompletedDesc")}
                      </span>
                    </p>
                  </div>
                ) : null}

                {/* State: Invited (Waiting Friend) */}
                {isInvited && !canEditInvite ? (
                  <div className="space-y-3 rounded-2xl border border-black/[0.06] bg-white/70 p-4 dark:border-white/[0.08] dark:bg-white/[0.04]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-medium text-[#1d1d1f] dark:text-white">
                        <RefreshCw className="h-3.5 w-3.5 animate-spin text-amber-500" />
                        <span>{t("oioiAccount.groupWaitingFriendPay")}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 rounded-full text-[11px]"
                          disabled={refreshingProgress}
                          onClick={() => void handleRefreshProgress()}
                        >
                          <RefreshCw
                            className={cn(
                              "me-1 h-3 w-3",
                              refreshingProgress && "animate-spin",
                            )}
                          />
                          {t("oioiAccount.groupRefreshProgressBtn")}
                        </Button>
                        {isLeader && !inviteeAlreadyPaid ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 rounded-full text-[11px]"
                            onClick={() => setShowChangeInvitee(true)}
                          >
                            {t("oioiAccount.groupChangeInviteeBtn")}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                    <p className="text-[11px] text-[#6e6e73] dark:text-[#a1a1a6]">
                      {t("oioiAccount.groupInvitedPopupTip", {
                        user:
                          current.inviteeDisplayName ||
                          `#${current.inviteeUserId}`,
                      })}
                    </p>
                  </div>
                ) : null}

                {/* State: Lookup & Send Invite */}
                {canEditInvite ? (
                  <div className="space-y-3 rounded-2xl border border-black/[0.06] bg-white/70 p-4 dark:border-white/[0.08] dark:bg-white/[0.04]">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#1d1d1f] dark:text-white">
                        {isInvited
                          ? t("oioiAccount.groupChangeInviteeTitle")
                          : t("oioiAccount.groupInviteInputTitle")}
                      </span>
                      {showChangeInvitee ? (
                        <button
                          type="button"
                          className="cursor-pointer text-[11px] text-[#86868b] hover:text-[#1d1d1f] dark:hover:text-white"
                          onClick={() => setShowChangeInvitee(false)}
                        >
                          {t("common.cancel")}
                        </button>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-2">
                      <Input
                        ref={lookupInputRef}
                        value={query}
                        onChange={(e) => {
                          setQuery(e.target.value);
                          if (lookupResult) setLookupResult(null);
                          if (lookupError) setLookupError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void handleLookup();
                          }
                        }}
                        placeholder={t("oioiAccount.groupLookupPlaceholder")}
                        className="h-9 rounded-xl text-xs"
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-9 shrink-0 rounded-xl"
                        disabled={lookingUp}
                        onClick={() => void handleLookup()}
                      >
                        {lookingUp ? (
                          <RefreshCw className="me-1 h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Search className="me-1 h-3.5 w-3.5" />
                        )}
                        {t("oioiAccount.groupLookupBtn")}
                      </Button>
                    </div>

                    {lookupError ? (
                      <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">
                        {lookupError}
                      </div>
                    ) : null}

                    {lookupResult ? (
                      <div
                        data-testid="group-lookup-preview"
                        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.06] px-3.5 py-2.5"
                      >
                        <div className="flex items-center gap-2.5">
                          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#1d1d1f] text-xs font-bold text-white dark:bg-white dark:text-[#1d1d1f]">
                            {lookupResult.avatarInitial ||
                              lookupResult.displayName.slice(0, 1)}
                          </span>
                          <div>
                            <div className="flex items-center gap-1.5 text-xs font-bold text-[#1d1d1f] dark:text-white">
                              <span>{lookupResult.displayName}</span>
                              <UserCheck className="h-3.5 w-3.5 text-emerald-500" />
                            </div>
                            <div className="font-mono text-[11px] text-[#6e6e73] dark:text-[#a1a1a6]">
                              ID: {lookupResult.userId} ·{" "}
                              {lookupResult.maskedUsername}
                            </div>
                          </div>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          className="rounded-full"
                          disabled={inviting}
                          onClick={() => void handleSendInvite()}
                        >
                          {inviting ? (
                            <RefreshCw className="me-1.5 h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Send className="me-1.5 h-3.5 w-3.5" />
                          )}
                          {t("oioiAccount.groupSendInviteBtn")}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* State: Expired Refund */}
                {isExpired && isLeader ? (
                  <div className="space-y-3 rounded-2xl border border-destructive/25 bg-destructive/[0.05] p-4">
                    <div className="grid grid-cols-3 gap-2 text-center text-xs">
                      <div className="rounded-xl bg-white/80 p-2.5 dark:bg-black/20">
                        <div className="text-[10px] text-[#86868b]">
                          {t("oioiAccount.groupPaidAmountLabel")}
                        </div>
                        <div className="mt-0.5 font-mono font-bold text-[#1d1d1f] dark:text-white">
                          ¥{current.groupAmount}
                        </div>
                      </div>
                      <div className="rounded-xl bg-white/80 p-2.5 dark:bg-black/20">
                        <div className="text-[10px] text-[#86868b]">
                          {t("oioiAccount.groupFeeDeductionLabel", {
                            feePercent,
                          })}
                        </div>
                        <div className="mt-0.5 font-mono font-bold text-rose-600 dark:text-rose-300">
                          -¥{current.refundFeeAmount}
                        </div>
                      </div>
                      <div className="rounded-xl bg-white/80 p-2.5 dark:bg-black/20">
                        <div className="text-[10px] text-[#86868b]">
                          {t("oioiAccount.groupRefundableLabel")}
                        </div>
                        <div className="mt-0.5 font-mono font-bold text-emerald-600 dark:text-emerald-300">
                          ¥{current.refundableAmount}
                        </div>
                      </div>
                    </div>

                    {current.refundStatus === "none" ? (
                      <div className="space-y-2.5">
                        <Textarea
                          value={refundNote}
                          onChange={(e) => setRefundNote(e.target.value)}
                          placeholder={t(
                            "oioiAccount.groupRefundNotePlaceholder",
                          )}
                          rows={2}
                          maxLength={300}
                          className="rounded-xl text-xs"
                        />
                        <Button
                          type="button"
                          className="w-full rounded-full"
                          disabled={submittingRefund}
                          onClick={() => void handleSubmitRefund()}
                        >
                          {submittingRefund ? (
                            <RefreshCw className="me-1.5 h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Ticket className="me-1.5 h-3.5 w-3.5" />
                          )}
                          {t("oioiAccount.groupSubmitRefundBtn")}
                        </Button>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/80 px-3 py-2.5 text-xs dark:bg-black/20">
                        <div>
                          <span className="font-semibold text-[#1d1d1f] dark:text-white">
                            {current.refundStatus === "refunded"
                              ? t("oioiAccount.groupRefundStatusDone")
                              : t("oioiAccount.groupRefundStatusSubmitted")}
                          </span>
                          {current.refundTicketNo ? (
                            <span className="ms-2 font-mono text-[11px] text-[#86868b]">
                              {current.refundTicketNo}
                            </span>
                          ) : null}
                        </div>
                        {onOpenTickets ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 rounded-full text-[11px]"
                            onClick={() => {
                              onOpenChange(false);
                              onOpenTickets();
                            }}
                          >
                            {t("oioiAccount.groupViewTicketBtn")}
                          </Button>
                        ) : null}
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end border-t border-black/[0.06] px-6 py-3 dark:border-white/[0.08]">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="rounded-full"
            onClick={() => handleDialogOpenChange(false)}
          >
            {t("oioiAccount.subClose")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
