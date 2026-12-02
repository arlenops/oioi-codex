import { describe, expect, it } from "vitest";
import {
  formatQuotaResetPeriod,
  formatRemainingDays,
  formatShortQuotaUsd,
  formatSubscriptionDuration,
  formatUnixDate,
} from "@/components/oioi/subscriptionFormat";

describe("subscriptionFormat", () => {
  it("formats subscription durations in zh and en", () => {
    expect(formatSubscriptionDuration("month", 1, 0, "zh")).toBe("1 个月");
    expect(formatSubscriptionDuration("month", 3, 0, "en")).toBe("3 months");
    expect(formatSubscriptionDuration("day", 7, 0, "zh")).toBe("7 天");
    expect(formatSubscriptionDuration("year", 1, 0, "en")).toBe("1 year");
    expect(formatSubscriptionDuration("custom", 0, 86400, "zh")).toBe("1 天");
    expect(formatSubscriptionDuration("custom", 0, 7200, "en")).toBe("2 hours");
  });

  it("formats quota reset periods cleanly", () => {
    expect(formatQuotaResetPeriod("daily", 0, "zh")).toBe("每日 00:00 重置");
    expect(formatQuotaResetPeriod("weekly", 0, "en")).toBe("Resets Mon 00:00");
    expect(formatQuotaResetPeriod("monthly", 0, "zh")).toBe(
      "每月 1 日 00:00 重置",
    );
    expect(formatQuotaResetPeriod("never", 0, "zh")).toBe("周期内总计额度");
    expect(formatQuotaResetPeriod("custom", 86400 * 2, "zh")).toBe(
      "每 2 天重置",
    );
    expect(formatQuotaResetPeriod("custom", 3600, "zh")).toBe("每 1 小时重置");
    expect(formatQuotaResetPeriod("custom", 1800, "en")).toBe(
      "Resets every 30m",
    );
  });

  it("formats remaining days, dates and short USD amounts", () => {
    expect(formatRemainingDays(1000 + 5 * 86400 + 60, 1000, "zh")).toBe(
      "剩 5 天",
    );
    expect(formatRemainingDays(1000 + 3 * 3600, 1000, "en")).toBe("3h left");
    expect(formatRemainingDays(900, 1000, "zh")).toBe("即将到期");
    expect(formatRemainingDays(0, 1000, "zh")).toBe("有效中");
    expect(formatUnixDate(0, "zh")).toBe("");
    expect(formatUnixDate(1798768198, "en")).not.toBe("");
    expect(formatShortQuotaUsd(20)).toBe("$20.00");
    expect(formatShortQuotaUsd(0.25)).toBe("$0.2500");
    expect(formatShortQuotaUsd(0)).toBe("$0.00");
  });
});
