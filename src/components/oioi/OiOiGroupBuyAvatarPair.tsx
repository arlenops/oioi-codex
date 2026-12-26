import type { ReactNode } from "react";
import { Check, Clock, Plus, Users } from "lucide-react";
import { cn } from "@/lib/utils";

export interface OiOiGroupBuyAvatarPairProps {
  size?: "md" | "sm";
  leaderName: string;
  leaderBadge: string;
  leaderStatus: string;
  leaderPaid?: boolean;
  inviteeState: "empty" | "invited" | "paid" | "expired";
  inviteeName: string;
  inviteeBadge: string;
  inviteeStatus: string;
  bridgeLabel: string;
  bridgeTone: "rose" | "emerald" | "muted";
  onEmptySlotClick?: () => void;
  emptySlotAriaLabel?: string;
  emptySlotTestId?: string;
  inviteeFooter?: ReactNode;
  className?: string;
}

function avatarChar(name: string, fallback: string): string {
  const cleaned = name.trim();
  if (!cleaned) return fallback;
  return Array.from(cleaned)[0]?.toUpperCase() || fallback;
}

export function OiOiGroupBuyAvatarPair({
  size = "md",
  leaderName,
  leaderBadge,
  leaderStatus,
  leaderPaid = true,
  inviteeState,
  inviteeName,
  inviteeBadge,
  inviteeStatus,
  bridgeLabel,
  bridgeTone,
  onEmptySlotClick,
  emptySlotAriaLabel,
  emptySlotTestId,
  inviteeFooter,
  className,
}: OiOiGroupBuyAvatarPairProps) {
  const isMd = size === "md";
  const circleSize = isMd ? "h-[60px] w-[60px]" : "h-11 w-11";
  const initialText = isMd ? "text-lg" : "text-sm";
  const plusIconSize = isMd ? "h-6 w-6" : "h-5 w-5";
  const dotSize = isMd ? "h-5 w-5" : "h-4 w-4";
  const dotIconSize = isMd ? "h-3 w-3" : "h-2.5 w-2.5";
  const badgeText = isMd
    ? "px-2 py-0.5 text-[10px]"
    : "px-1.5 py-[1px] text-[9px]";
  const badgeOffset = isMd ? "-bottom-2" : "-bottom-1.5";
  const nameTopMargin = isMd ? "mt-3.5" : "mt-2.5";
  const nameText = isMd ? "text-xs font-bold" : "text-[11px] font-semibold";
  const statusText = isMd ? "text-[11px]" : "text-[10px]";

  const bridgeLineColor =
    bridgeTone === "emerald"
      ? "border-emerald-400/70"
      : bridgeTone === "rose"
        ? "border-rose-400/70"
        : "border-black/15 dark:border-white/20";

  const bridgePillClass =
    bridgeTone === "emerald"
      ? "border-emerald-500/30 bg-emerald-50 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200"
      : bridgeTone === "rose"
        ? "border-rose-500/30 bg-rose-50 text-rose-600 dark:bg-rose-500/20 dark:text-rose-200"
        : "border-black/10 bg-zinc-100 text-zinc-500 dark:border-white/15 dark:bg-white/10 dark:text-zinc-300";

  const inviteeCircleInner =
    inviteeState === "empty" ? (
      <>
        <Plus className={cn(plusIconSize, "stroke-[2.5]")} aria-hidden="true" />
        <span
          className={cn(
            "pointer-events-none absolute left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-gradient-to-r from-rose-500 to-orange-500 font-bold leading-tight text-white shadow-sm",
            badgeOffset,
            badgeText,
          )}
        >
          {inviteeBadge}
        </span>
      </>
    ) : inviteeState === "paid" ? (
      <>
        <span>{avatarChar(inviteeName, "友")}</span>
        <span
          className={cn(
            "absolute -right-0.5 -top-0.5 flex items-center justify-center rounded-full bg-emerald-500 text-white shadow-sm ring-2 ring-white dark:ring-[#1c1c21]",
            dotSize,
          )}
        >
          <Check className={cn(dotIconSize, "stroke-[3]")} aria-hidden="true" />
        </span>
        <span
          className={cn(
            "pointer-events-none absolute left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-emerald-500 font-bold leading-tight text-white shadow-sm",
            badgeOffset,
            badgeText,
          )}
        >
          {inviteeBadge}
        </span>
      </>
    ) : inviteeState === "invited" ? (
      <>
        <span>{avatarChar(inviteeName, "友")}</span>
        <span
          className={cn(
            "absolute -right-0.5 -top-0.5 flex items-center justify-center rounded-full bg-amber-500 text-white shadow-sm ring-2 ring-white dark:ring-[#1c1c21]",
            dotSize,
          )}
        >
          <Clock
            className={cn(dotIconSize, "stroke-[2.6]")}
            aria-hidden="true"
          />
        </span>
        <span
          className={cn(
            "pointer-events-none absolute left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-gradient-to-r from-rose-500 to-amber-500 font-bold leading-tight text-white shadow-sm",
            badgeOffset,
            badgeText,
          )}
        >
          {inviteeBadge}
        </span>
      </>
    ) : (
      <>
        <Users
          className={cn(isMd ? "h-5 w-5" : "h-4 w-4")}
          aria-hidden="true"
        />
        <span
          className={cn(
            "pointer-events-none absolute left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-zinc-400 font-bold leading-tight text-white shadow-sm dark:bg-zinc-600",
            badgeOffset,
            badgeText,
          )}
        >
          {inviteeBadge}
        </span>
      </>
    );

  return (
    <div
      className={cn(
        "flex items-start justify-center",
        isMd ? "gap-3" : "gap-2",
        className,
      )}
    >
      {/* Leader seat */}
      <div
        className={cn(
          "flex min-w-0 flex-1 flex-col items-center text-center",
          isMd ? "max-w-[148px]" : "max-w-[120px]",
        )}
      >
        <div
          className={cn(
            "relative flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-amber-400 via-orange-400 to-rose-500 font-bold text-white shadow-md ring-2 ring-amber-400/80 ring-offset-2 ring-offset-white dark:ring-offset-[#1c1c21]",
            circleSize,
            initialText,
          )}
        >
          <span>{avatarChar(leaderName, "团")}</span>
          {leaderPaid ? (
            <span
              className={cn(
                "absolute -right-0.5 -top-0.5 flex items-center justify-center rounded-full bg-emerald-500 text-white shadow-sm ring-2 ring-white dark:ring-[#1c1c21]",
                dotSize,
              )}
            >
              <Check
                className={cn(dotIconSize, "stroke-[3]")}
                aria-hidden="true"
              />
            </span>
          ) : (
            <span
              className={cn(
                "absolute -right-0.5 -top-0.5 flex items-center justify-center rounded-full bg-amber-500 text-white shadow-sm ring-2 ring-white dark:ring-[#1c1c21]",
                dotSize,
              )}
            >
              <Clock
                className={cn(dotIconSize, "stroke-[2.6]")}
                aria-hidden="true"
              />
            </span>
          )}
          <span
            className={cn(
              "pointer-events-none absolute left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-gradient-to-r from-amber-500 to-orange-500 font-bold leading-tight text-white shadow-sm",
              badgeOffset,
              badgeText,
            )}
          >
            {leaderBadge}
          </span>
        </div>
        <div
          className={cn(
            "max-w-full truncate text-[#1d1d1f] dark:text-white",
            nameTopMargin,
            nameText,
          )}
        >
          {leaderName}
        </div>
        <div
          className={cn(
            "mt-0.5 max-w-full truncate text-[#6e6e73] dark:text-[#a1a1a6]",
            statusText,
          )}
        >
          {leaderStatus}
        </div>
      </div>

      {/* Center dashed bridge */}
      <div
        className={cn(
          "relative flex shrink-0 items-center justify-center",
          isMd ? "h-[60px] w-[76px]" : "h-11 w-[58px]",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "absolute inset-x-0 top-1/2 -translate-y-1/2 border-t-2 border-dashed",
            bridgeLineColor,
          )}
        />
        <span
          className={cn(
            "relative z-10 whitespace-nowrap rounded-full border font-semibold leading-none shadow-xs",
            isMd ? "px-2 py-1 text-[10px]" : "px-1.5 py-0.5 text-[9px]",
            bridgePillClass,
          )}
        >
          {bridgeLabel}
        </span>
      </div>

      {/* Invitee / Plus seat */}
      <div
        className={cn(
          "flex min-w-0 flex-1 flex-col items-center text-center",
          isMd ? "max-w-[148px]" : "max-w-[120px]",
        )}
      >
        {inviteeState === "empty" && onEmptySlotClick ? (
          <button
            type="button"
            data-testid={emptySlotTestId}
            aria-label={emptySlotAriaLabel || inviteeBadge}
            onClick={onEmptySlotClick}
            className={cn(
              "relative flex shrink-0 cursor-pointer items-center justify-center rounded-full border-2 border-dashed border-rose-400/80 bg-rose-500/[0.06] text-rose-500 transition-all duration-150 hover:scale-105 hover:border-rose-500 hover:bg-rose-500/[0.12] active:scale-95 dark:border-rose-400/70 dark:bg-rose-400/[0.08] dark:text-rose-300",
              circleSize,
            )}
          >
            {inviteeCircleInner}
          </button>
        ) : (
          <div
            className={cn(
              "relative flex shrink-0 items-center justify-center rounded-full font-bold",
              circleSize,
              initialText,
              inviteeState === "empty"
                ? "border-2 border-dashed border-rose-400/80 bg-rose-500/[0.06] text-rose-500 dark:border-rose-400/70 dark:bg-rose-400/[0.08] dark:text-rose-300"
                : inviteeState === "paid"
                  ? "bg-gradient-to-br from-emerald-400 to-teal-500 text-white shadow-md ring-2 ring-emerald-400/75 ring-offset-2 ring-offset-white dark:ring-offset-[#1c1c21]"
                  : inviteeState === "invited"
                    ? "border-2 border-dashed border-rose-400/70 bg-gradient-to-br from-rose-50 to-amber-50 text-rose-600 shadow-xs dark:border-rose-400/60 dark:from-rose-500/20 dark:to-amber-500/20 dark:text-rose-200"
                    : "border-2 border-dashed border-zinc-300 bg-zinc-100 text-zinc-400 dark:border-zinc-600 dark:bg-white/5 dark:text-zinc-500",
            )}
          >
            {inviteeCircleInner}
          </div>
        )}
        <div
          className={cn(
            "max-w-full truncate text-[#1d1d1f] dark:text-white",
            nameTopMargin,
            nameText,
          )}
        >
          {inviteeName}
        </div>
        <div
          className={cn(
            "mt-0.5 max-w-full truncate text-[#6e6e73] dark:text-[#a1a1a6]",
            statusText,
          )}
        >
          {inviteeStatus}
        </div>
        {inviteeFooter ? <div className="mt-2">{inviteeFooter}</div> : null}
      </div>
    </div>
  );
}
