import { describe, expect, it } from "vitest";
import {
  formatQuotaResetPeriod,
  formatRemainingDays,
  formatShortQuotaUsd,
  formatSubscriptionDuration,
  formatUnixDate,
  formatWeeklyResetCountdown,
  resolvePlanQuotaDisplay,
  resolveSubscriptionQuota,
  sortActiveSubscriptions,
} from "@/components/oioi/subscriptionFormat";
import type {
  OiOiActiveSubscriptionItem,
  OiOiCodexPlan,
} from "@/lib/api/oioiAccount";

function makeSubItem(
  overrides: Partial<OiOiActiveSubscriptionItem> = {},
): OiOiActiveSubscriptionItem {
  return {
    id: 1,
    planId: 10,
    planTitle: "季卡",
    status: "active",
    unlimitedQuota: false,
    amountTotalUnits: 150_000_000,
    amountUsedUnits: 215_000,
    amountRemainUnits: 149_785_000,
    totalUsd: 300,
    usedUsd: 0.43,
    remainingUsd: 299.57,
    startTime: 1800000000,
    endTime: 1800000000 + 90 * 86400,
    lastResetTime: 1800000000,
    nextResetTime: 1800000000 + 2 * 86400,
    durationUnit: "month",
    durationValue: 3,
    quotaResetPeriod: "weekly",
    allowWalletOverflow: false,
    ...overrides,
  };
}

function makePlan(overrides: Partial<OiOiCodexPlan> = {}): OiOiCodexPlan {
  return {
    id: 1,
    code: "quarter",
    name: "季卡",
    description: "",
    planType: "subscription",
    quotaCents: 30000,
    quotaUsd: 300,
    amountFen: 9900,
    amount: "99.00",
    badge: "",
    sortOrder: 1,
    enabled: true,
    newapiPlanId: 10,
    unlimitedQuota: false,
    totalQuotaUnits: 150_000_000,
    displayTotalQuotaCents: 360000,
    displayTotalQuotaUsd: 3600,
    weeklyQuotaReset: true,
    weeklyQuotaCents: 30000,
    weeklyQuotaUsd: 300,
    durationUnit: "month",
    durationValue: 3,
    quotaResetPeriod: "weekly",
    ...overrides,
  };
}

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

  it("resolves weekly + total progress for a weekly-reset subscription across lifecycle", () => {
    const start = 1800000000;
    const plan = makePlan();

    // 第 1 周：剩余接近 3600 总额度
    const week1 = resolveSubscriptionQuota(
      makeSubItem({
        startTime: start,
        endTime: start + 90 * 86400,
        nextResetTime: start + 2 * 86400,
      }),
      plan,
      start + 100,
    );
    expect(week1.hasWeeklyLimit).toBe(true);
    expect(week1.weeklyRemainingUsd).toBeCloseTo(299.57, 2);
    expect(week1.weeklyTotalUsd).toBe(300);
    expect(week1.totalCapUsd).toBe(3600);
    expect(week1.totalRemainingUsd).toBeCloseTo(3599.57, 2);
    expect(week1.nextResetTime).toBe(start + 2 * 86400);

    // 仅剩 2 个完整重置周期（当前周 + 后续 2 周）
    const mid = resolveSubscriptionQuota(
      makeSubItem({
        startTime: start,
        endTime: start + 90 * 86400,
        nextResetTime: start + 76 * 86400,
        usedUsd: 10,
        remainingUsd: 290,
      }),
      plan,
      start + 70 * 86400,
    );
    expect(mid.totalRemainingUsd).toBeCloseTo(890, 2);

    // 最后一周（到期前不再有下一次重置）：总额度剩余等于本周剩余
    const finalWeek = resolveSubscriptionQuota(
      makeSubItem({
        startTime: start,
        endTime: start + 90 * 86400,
        nextResetTime: start + 92 * 86400,
        usedUsd: 50,
        remainingUsd: 250,
      }),
      plan,
      start + 88 * 86400,
    );
    expect(finalWeek.totalRemainingUsd).toBeCloseTo(250, 2);
  });

  it("falls back to inferred total from duration when /api/codex/plans metadata is unavailable", () => {
    const start = 1800000000;
    const resolved = resolveSubscriptionQuota(
      makeSubItem({
        startTime: start,
        endTime: start + 90 * 86400,
        nextResetTime: start + 2 * 86400,
      }),
      undefined,
      start + 100,
    );
    expect(resolved.hasWeeklyLimit).toBe(true);
    expect(resolved.weeklyTotalUsd).toBe(300);
    // 3 month * 4 weeks * 300 = 3600
    expect(resolved.totalCapUsd).toBe(3600);
    expect(resolved.totalRemainingUsd).toBeCloseTo(3599.57, 2);
  });

  it("omits weekly limit metadata when plan has no weekly limit", () => {
    const weeklyOffItem = makeSubItem({
      id: 2,
      planId: 20,
      planTitle: "周卡 7$",
      totalUsd: 7,
      usedUsd: 0.05,
      remainingUsd: 6.95,
      durationUnit: "day",
      durationValue: 7,
      quotaResetPeriod: "never",
      nextResetTime: 1800100000,
    });
    const plan = makePlan({
      id: 2,
      newapiPlanId: 20,
      name: "周卡 7$",
      quotaUsd: 7,
      displayTotalQuotaCents: 700,
      displayTotalQuotaUsd: 7,
      weeklyQuotaReset: false,
      weeklyQuotaCents: 0,
      weeklyQuotaUsd: 0,
      durationUnit: "day",
      durationValue: 7,
      quotaResetPeriod: "never",
    });

    const resolved = resolveSubscriptionQuota(weeklyOffItem, plan, 1800000100);
    expect(resolved.hasWeeklyLimit).toBe(false);
    expect(resolved.nextResetTime).toBe(0);
    expect(resolved.totalCapUsd).toBe(7);
    expect(resolved.totalRemainingUsd).toBeCloseTo(6.95, 2);
    expect(resolved.unlimitedTotal).toBe(false);
  });

  it("handles unlimited quota plans without weekly limit and sorts multi-plan lists consistently", () => {
    const unlim = makeSubItem({
      id: 5,
      planTitle: "无限版",
      unlimitedQuota: true,
      totalUsd: 0,
      usedUsd: 12.5,
      remainingUsd: 0,
      endTime: 1800000000 + 10 * 86400,
      quotaResetPeriod: "never",
    });
    const resolved = resolveSubscriptionQuota(unlim, undefined, 1800000000);
    expect(resolved.hasWeeklyLimit).toBe(false);
    expect(resolved.unlimitedTotal).toBe(true);
    expect(resolved.usedUsd).toBe(12.5);

    const sooner = makeSubItem({
      id: 1,
      planTitle: "周卡",
      endTime: 1800000000 + 7 * 86400,
    });
    const later = makeSubItem({
      id: 2,
      planTitle: "季卡",
      endTime: 1800000000 + 90 * 86400,
    });
    const perpetual = makeSubItem({
      id: 3,
      planTitle: "永久",
      endTime: 0,
    });
    const sorted = sortActiveSubscriptions([sooner, later, perpetual, unlim]);
    expect(sorted.map((s) => s.id)).toEqual([5, 3, 2, 1]);
  });

  it("keeps weekly limit when upstream quotaResetPeriod is weekly even if legacy plan row defaults weeklyQuotaReset to false", () => {
    const start = 1800000000;
    const legacyPlan = makePlan({
      displayTotalQuotaCents: 0,
      displayTotalQuotaUsd: 0,
      weeklyQuotaReset: false,
      weeklyQuotaCents: 0,
      weeklyQuotaUsd: 0,
      quotaResetPeriod: "weekly",
      durationUnit: "month",
      durationValue: 3,
      quotaUsd: 300,
    });

    const resolved = resolveSubscriptionQuota(
      makeSubItem({
        startTime: start,
        endTime: start + 90 * 86400,
        nextResetTime: start + 2 * 86400,
      }),
      legacyPlan,
      start + 100,
    );
    expect(resolved.hasWeeklyLimit).toBe(true);
    expect(resolved.weeklyTotalUsd).toBe(300);
    expect(resolved.weeklyRemainingUsd).toBeCloseTo(299.57, 2);
    expect(resolved.totalCapUsd).toBe(3600);
    expect(resolved.totalRemainingUsd).toBeCloseTo(3599.57, 2);

    const legacyDisplay = resolvePlanQuotaDisplay(legacyPlan);
    expect(legacyDisplay.hasWeeklyLimit).toBe(true);
    expect(legacyDisplay.weeklyQuotaUsd).toBe(300);
    expect(legacyDisplay.displayTotalUsd).toBe(3600);

    const nonWeeklyPlan = makePlan({
      weeklyQuotaReset: false,
      weeklyQuotaCents: 0,
      weeklyQuotaUsd: 0,
      displayTotalQuotaCents: 700,
      displayTotalQuotaUsd: 7,
      quotaResetPeriod: "never",
      durationUnit: "day",
      durationValue: 7,
      quotaUsd: 7,
    });
    expect(resolvePlanQuotaDisplay(nonWeeklyPlan)).toEqual({
      hasWeeklyLimit: false,
      weeklyQuotaUsd: 0,
      displayTotalUsd: 7,
    });
  });

  it("formats 7-day weekly reset countdown in zh and en and handles boundary cases", () => {
    const baseNow = 1800000000;
    const multiDayReset = baseNow + 2 * 86400 + 3 * 3600 + 15 * 60;
    expect(formatWeeklyResetCountdown(multiDayReset, baseNow, "zh")).toBe(
      "2天03时15分钟后重置周限额",
    );
    expect(formatWeeklyResetCountdown(multiDayReset, baseNow, "en")).toBe(
      "Resets weekly limit in 2d 03h 15m",
    );

    const underDayReset = baseNow + 5 * 3600 + 42 * 60;
    expect(formatWeeklyResetCountdown(underDayReset, baseNow, "zh")).toBe(
      "0天05时42分钟后重置周限额",
    );

    // 不足 1 分钟向上取整到 1 分钟
    expect(formatWeeklyResetCountdown(baseNow + 25, baseNow, "zh")).toBe(
      "0天00时01分钟后重置周限额",
    );

    // 整 7 天周期边界
    expect(formatWeeklyResetCountdown(baseNow + 7 * 86400, baseNow, "zh")).toBe(
      "7天00时00分钟后重置周限额",
    );

    // 已到重置时间
    expect(formatWeeklyResetCountdown(baseNow, baseNow, "zh")).toBe(
      "即将重置周限额",
    );
    expect(formatWeeklyResetCountdown(baseNow - 30, baseNow, "en")).toBe(
      "Weekly limit resetting soon",
    );

    // 无效时间戳返回空串
    expect(formatWeeklyResetCountdown(0, baseNow, "zh")).toBe("");
    expect(formatWeeklyResetCountdown(undefined, baseNow, "en")).toBe("");
  });

  it("infers next 7-day reset timestamp from lastResetTime or startTime when nextResetTime is missing", () => {
    const start = 1800000000;
    const weekSecs = 7 * 86400;
    const plan = makePlan();

    const fromLastReset = resolveSubscriptionQuota(
      makeSubItem({
        startTime: start,
        lastResetTime: start + weekSecs,
        nextResetTime: 0,
        endTime: start + 12 * weekSecs,
      }),
      plan,
      start + weekSecs + 2 * 86400,
    );
    expect(fromLastReset.hasWeeklyLimit).toBe(true);
    expect(fromLastReset.nextResetTime).toBe(start + 2 * weekSecs);

    const fromStartTime = resolveSubscriptionQuota(
      makeSubItem({
        startTime: start,
        lastResetTime: 0,
        nextResetTime: 0,
        endTime: start + 12 * weekSecs,
      }),
      plan,
      start + 3 * 86400,
    );
    expect(fromStartTime.nextResetTime).toBe(start + weekSecs);
  });
});
