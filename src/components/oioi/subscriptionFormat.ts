export type UiLang = "zh" | "en";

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
