import type {
  OiOiActiveSubscriptionItem,
  OiOiCodexPlan,
} from "@/lib/api/oioiAccount";

export type UiLang = "zh" | "en";

const WEEK_SECONDS = 7 * 24 * 3600;

export interface ResolvedSubscriptionQuota {
  hasWeeklyLimit: boolean;
  weeklyRemainingUsd: number;
  weeklyTotalUsd: number;
  weeklyPct: number;
  unlimitedTotal: boolean;
  totalRemainingUsd: number;
  totalCapUsd: number;
  totalPct: number;
  usedUsd: number;
  nextResetTime: number;
}

export function resolveUiLang(language?: string): UiLang {
  return language?.toLowerCase().startsWith("en") ? "en" : "zh";
}

export function formatShortQuotaUsd(value: number | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return "$0.00";
  }
  return value >= 1 ? `$${value.toFixed(2)}` : `$${value.toFixed(4)}`;
}

export function formatSubscriptionDuration(
  unit?: string,
  value?: number,
  customSeconds?: number,
  lang: UiLang = "zh",
): string {
  const count = typeof value === "number" && value > 0 ? value : 1;
  const cleanUnit = (unit || "").trim().toLowerCase();
  if (lang === "en") {
    switch (cleanUnit) {
      case "year":
        return count === 1 ? "1 year" : `${count} years`;
      case "month":
        return count === 1 ? "1 month" : `${count} months`;
      case "day":
        return count === 1 ? "1 day" : `${count} days`;
      case "hour":
        return count === 1 ? "1 hour" : `${count} hours`;
      case "custom": {
        const secs = Math.max(0, customSeconds || 0);
        if (secs > 0 && secs % 86400 === 0) {
          const days = secs / 86400;
          return days === 1 ? "1 day" : `${days} days`;
        }
        if (secs > 0 && secs % 3600 === 0) {
          const hours = secs / 3600;
          return hours === 1 ? "1 hour" : `${hours} hours`;
        }
        return `${secs}s`;
      }
      default:
        return "Subscription";
    }
  }

  switch (cleanUnit) {
    case "year":
      return `${count} 年`;
    case "month":
      return `${count} 个月`;
    case "day":
      return `${count} 天`;
    case "hour":
      return `${count} 小时`;
    case "custom": {
      const secs = Math.max(0, customSeconds || 0);
      if (secs > 0 && secs % 86400 === 0) return `${secs / 86400} 天`;
      if (secs > 0 && secs % 3600 === 0) return `${secs / 3600} 小时`;
      return `${secs} 秒`;
    }
    default:
      return "固定周期";
  }
}

export function formatQuotaResetPeriod(
  period?: string,
  customSeconds?: number,
  lang: UiLang = "zh",
): string {
  const clean = (period || "").trim().toLowerCase();
  if (lang === "en") {
    switch (clean) {
      case "daily":
        return "Resets daily 00:00";
      case "weekly":
        return "Resets Mon 00:00";
      case "monthly":
        return "Resets 1st 00:00";
      case "custom": {
        const secs = Math.max(0, customSeconds || 0);
        if (secs > 0 && secs % 86400 === 0) {
          return `Resets every ${secs / 86400}d`;
        }
        if (secs > 0 && secs % 3600 === 0) {
          return `Resets every ${secs / 3600}h`;
        }
        if (secs > 0 && secs % 60 === 0) {
          return `Resets every ${secs / 60}m`;
        }
        return secs > 0 ? `Resets every ${secs}s` : "Custom reset";
      }
      default:
        return "Cycle total quota";
    }
  }

  switch (clean) {
    case "daily":
      return "每日 00:00 重置";
    case "weekly":
      return "每周一 00:00 重置";
    case "monthly":
      return "每月 1 日 00:00 重置";
    case "custom": {
      const secs = Math.max(0, customSeconds || 0);
      if (secs > 0 && secs % 86400 === 0) return `每 ${secs / 86400} 天重置`;
      if (secs > 0 && secs % 3600 === 0) return `每 ${secs / 3600} 小时重置`;
      if (secs > 0 && secs % 60 === 0) return `每 ${secs / 60} 分钟重置`;
      return secs > 0 ? `每 ${secs} 秒重置` : "自定义重置";
    }
    default:
      return "周期内总计额度";
  }
}

export function formatUnixDate(
  unixSeconds?: number,
  lang: UiLang = "zh",
  includeTime = false,
): string {
  if (!unixSeconds || unixSeconds <= 0) return "";
  const d = new Date(unixSeconds * 1000);
  if (Number.isNaN(d.getTime())) return "";
  const locale = lang === "en" ? "en-US" : "zh-CN";
  return d.toLocaleString(
    locale,
    includeTime
      ? {
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        }
      : {
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        },
  );
}

export function formatRemainingDays(
  endUnixSeconds?: number,
  nowUnixSeconds: number = Math.floor(Date.now() / 1000),
  lang: UiLang = "zh",
): string {
  if (!endUnixSeconds || endUnixSeconds <= 0) {
    return lang === "en" ? "Active" : "有效中";
  }
  const diff = endUnixSeconds - nowUnixSeconds;
  if (diff <= 0) {
    return lang === "en" ? "Expiring" : "即将到期";
  }
  const days = Math.floor(diff / 86400);
  if (days >= 1) {
    return lang === "en" ? `${days}d left` : `剩 ${days} 天`;
  }
  const hours = Math.max(1, Math.ceil(diff / 3600));
  return lang === "en" ? `${hours}h left` : `剩 ${hours} 小时`;
}

export function formatWeeklyResetCountdown(
  nextResetUnixSeconds?: number,
  nowUnixSeconds: number = Math.floor(Date.now() / 1000),
  lang: UiLang = "zh",
): string {
  if (!nextResetUnixSeconds || nextResetUnixSeconds <= 0) {
    return "";
  }
  const diff = nextResetUnixSeconds - nowUnixSeconds;
  if (diff <= 0) {
    return lang === "en" ? "Weekly limit resetting soon" : "即将重置周限额";
  }
  const totalMinutes = Math.max(1, Math.ceil(diff / 60));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  const hh = String(hours).padStart(2, "0");
  const mm = String(minutes).padStart(2, "0");
  return lang === "en"
    ? `Resets weekly limit in ${days}d ${hh}h ${mm}m`
    : `${days}天${hh}时${mm}分钟后重置周限额`;
}

function firstPositive(...values: Array<number | undefined>): number {
  for (const val of values) {
    if (typeof val === "number" && Number.isFinite(val) && val > 0) {
      return val;
    }
  }
  return 0;
}

function clampPct(remaining: number, total: number): number {
  if (!(total > 0)) return 0;
  return Math.min(100, Math.max(0, (remaining / total) * 100));
}

export interface ResolvedPlanDisplaySummary {
  hasWeeklyLimit: boolean;
  weeklyQuotaUsd: number;
  displayTotalUsd: number;
}

export function inferPlanWeeks(
  durationUnit?: string,
  durationValue?: number,
  customSeconds?: number,
  startTime?: number,
  endTime?: number,
): number {
  const unit = (durationUnit || "").trim().toLowerCase();
  const val = durationValue && durationValue > 0 ? durationValue : 1;
  const start = startTime || 0;
  const end = endTime || 0;
  const customSecs =
    customSeconds && customSeconds > 0
      ? customSeconds
      : end > start && start > 0
        ? end - start
        : 0;

  if (unit === "year") return Math.max(1, val * 52);
  if (unit === "month") return Math.max(1, val * 4);
  if (unit === "day") return Math.max(1, Math.floor(val / 7));
  if (unit === "custom" && customSecs >= WEEK_SECONDS) {
    return Math.max(1, Math.floor(customSecs / WEEK_SECONDS));
  }
  if (end > start && start > 0) {
    return Math.max(1, Math.round((end - start) / WEEK_SECONDS));
  }
  return 1;
}

function inferTotalWeeks(
  item: OiOiActiveSubscriptionItem,
  plan?: OiOiCodexPlan,
): number {
  return inferPlanWeeks(
    item.durationUnit || plan?.durationUnit,
    item.durationValue && item.durationValue > 0
      ? item.durationValue
      : plan?.durationValue,
    plan?.customSeconds,
    item.startTime,
    item.endTime,
  );
}

export function resolvePlanQuotaDisplay(
  plan: OiOiCodexPlan,
): ResolvedPlanDisplaySummary {
  const period = (plan.quotaResetPeriod || "").trim().toLowerCase();
  const resetSecs = plan.quotaResetCustomSeconds || 0;
  const upstreamIsWeeklyReset =
    period === "weekly" || (period === "custom" && resetSecs === WEEK_SECONDS);
  const weeklyQuotaUsd =
    upstreamIsWeeklyReset || plan.weeklyQuotaReset === true
      ? firstPositive(
          plan.weeklyQuotaUsd,
          (plan.weeklyQuotaCents ?? 0) / 100,
          !plan.unlimitedQuota && plan.quotaUsd > 0 ? plan.quotaUsd : 0,
        )
      : 0;
  const hasWeeklyLimit =
    (upstreamIsWeeklyReset || plan.weeklyQuotaReset === true) &&
    weeklyQuotaUsd > 0;
  const configuredTotalUsd = firstPositive(
    plan.displayTotalQuotaUsd,
    (plan.displayTotalQuotaCents ?? 0) / 100,
  );
  const displayTotalUsd =
    configuredTotalUsd > 0
      ? configuredTotalUsd
      : hasWeeklyLimit
        ? weeklyQuotaUsd *
          inferPlanWeeks(
            plan.durationUnit,
            plan.durationValue,
            plan.customSeconds,
          )
        : 0;

  return {
    hasWeeklyLimit,
    weeklyQuotaUsd,
    displayTotalUsd,
  };
}

export function sortActiveSubscriptions(
  items: OiOiActiveSubscriptionItem[],
): OiOiActiveSubscriptionItem[] {
  return [...items].sort((a, b) => {
    const aUnlim = Boolean(a.unlimitedQuota);
    const bUnlim = Boolean(b.unlimitedQuota);
    if (aUnlim !== bUnlim) return bUnlim ? 1 : -1;

    const aPerp = a.endTime <= 0;
    const bPerp = b.endTime <= 0;
    if (aPerp !== bPerp) return bPerp ? 1 : -1;

    if (a.endTime !== b.endTime) return b.endTime - a.endTime;

    if (a.amountRemainUnits !== b.amountRemainUnits) {
      return b.amountRemainUnits - a.amountRemainUnits;
    }

    return a.id - b.id;
  });
}

export function resolveSubscriptionQuota(
  item: OiOiActiveSubscriptionItem,
  plan?: OiOiCodexPlan,
  nowUnixSeconds: number = Math.floor(Date.now() / 1000),
): ResolvedSubscriptionQuota {
  const period = (item.quotaResetPeriod || plan?.quotaResetPeriod || "")
    .trim()
    .toLowerCase();
  const resetSecs =
    item.quotaResetCustomSeconds || plan?.quotaResetCustomSeconds || 0;
  const upstreamIsWeeklyReset =
    period === "weekly" || (period === "custom" && resetSecs === WEEK_SECONDS);
  const explicitWeeklyEnabled =
    item.weeklyQuotaReset === true || plan?.weeklyQuotaReset === true;

  let hasWeeklyLimit = upstreamIsWeeklyReset || explicitWeeklyEnabled;

  let weeklyTotalUsd = 0;
  let weeklyRemainingUsd = 0;
  let weeklyPct = 0;

  if (hasWeeklyLimit) {
    weeklyTotalUsd = firstPositive(
      item.weeklyQuotaUsd,
      (item.weeklyQuotaCents ?? 0) / 100,
      plan?.weeklyQuotaUsd,
      (plan?.weeklyQuotaCents ?? 0) / 100,
      !item.unlimitedQuota && item.totalUsd > 0 ? item.totalUsd : 0,
    );
    if (weeklyTotalUsd <= 0) {
      hasWeeklyLimit = false;
    } else {
      const usedUsd = Math.max(0, item.usedUsd || 0);
      weeklyRemainingUsd =
        !item.unlimitedQuota &&
        item.totalUsd > 0 &&
        Math.abs(weeklyTotalUsd - item.totalUsd) < 0.005
          ? Math.max(0, Math.min(weeklyTotalUsd, item.remainingUsd))
          : Math.max(0, weeklyTotalUsd - Math.min(weeklyTotalUsd, usedUsd));
      weeklyPct = clampPct(weeklyRemainingUsd, weeklyTotalUsd);
    }
  }

  const configuredTotal = firstPositive(
    item.displayTotalQuotaUsd,
    (item.displayTotalQuotaCents ?? 0) / 100,
    plan?.displayTotalQuotaUsd,
    (plan?.displayTotalQuotaCents ?? 0) / 100,
  );
  const usedUsd = Math.max(0, item.usedUsd || 0);

  let unlimitedTotal = false;
  let totalCapUsd = 0;
  let totalRemainingUsd = 0;
  let totalPct = 0;

  if (!hasWeeklyLimit) {
    if (item.unlimitedQuota && configuredTotal <= 0) {
      unlimitedTotal = true;
      totalPct = 100;
    } else {
      totalCapUsd =
        configuredTotal > 0 ? configuredTotal : Math.max(0, item.totalUsd || 0);
      totalRemainingUsd =
        !item.unlimitedQuota &&
        item.totalUsd > 0 &&
        Math.abs(totalCapUsd - item.totalUsd) < 0.005
          ? Math.max(0, Math.min(totalCapUsd, item.remainingUsd))
          : Math.max(0, totalCapUsd - usedUsd);
      totalPct = clampPct(totalRemainingUsd, totalCapUsd);
    }
  } else {
    const inferredTotal =
      configuredTotal > 0
        ? configuredTotal
        : weeklyTotalUsd * inferTotalWeeks(item, plan);
    totalCapUsd = Math.max(
      weeklyTotalUsd,
      configuredTotal > 0
        ? configuredTotal
        : Math.max(inferredTotal, item.totalUsd || 0),
    );

    if (
      !item.unlimitedQuota &&
      item.totalUsd > weeklyTotalUsd * 1.05 &&
      Math.abs(item.totalUsd - totalCapUsd) < 0.01
    ) {
      totalRemainingUsd = Math.max(0, Math.min(totalCapUsd, item.remainingUsd));
    } else if (totalCapUsd <= weeklyTotalUsd + 0.005) {
      totalRemainingUsd = Math.min(totalCapUsd, weeklyRemainingUsd);
    } else {
      const maxFutureQuota = Math.max(0, totalCapUsd - weeklyTotalUsd);
      let futureQuota = maxFutureQuota;
      if (item.endTime > 0) {
        const futureResets =
          item.nextResetTime > nowUnixSeconds
            ? item.endTime > item.nextResetTime
              ? Math.ceil((item.endTime - item.nextResetTime) / WEEK_SECONDS)
              : 0
            : item.endTime > nowUnixSeconds
              ? Math.floor((item.endTime - nowUnixSeconds) / WEEK_SECONDS)
              : 0;
        futureQuota = Math.min(maxFutureQuota, futureResets * weeklyTotalUsd);
      }
      totalRemainingUsd = Math.min(
        totalCapUsd,
        Math.max(0, weeklyRemainingUsd + futureQuota),
      );
    }
    totalPct = clampPct(totalRemainingUsd, totalCapUsd);
  }

  let resolvedNextResetTime = 0;
  if (hasWeeklyLimit) {
    if (item.nextResetTime > 0) {
      resolvedNextResetTime = item.nextResetTime;
    } else {
      const anchor =
        item.lastResetTime > 0 ? item.lastResetTime : item.startTime;
      if (anchor > 0) {
        const elapsed = Math.max(0, nowUnixSeconds - anchor);
        const cycles = Math.floor(elapsed / WEEK_SECONDS) + 1;
        const candidate = anchor + cycles * WEEK_SECONDS;
        if (item.endTime <= 0 || candidate < item.endTime) {
          resolvedNextResetTime = candidate;
        }
      }
    }
  }

  return {
    hasWeeklyLimit,
    weeklyRemainingUsd,
    weeklyTotalUsd,
    weeklyPct,
    unlimitedTotal,
    totalRemainingUsd,
    totalCapUsd,
    totalPct,
    usedUsd,
    nextResetTime: resolvedNextResetTime,
  };
}
