import type { OiOiSubscriptionSummary } from "@/lib/api/oioiAccount";

export const OIOI_KNOWN_SUBSCRIPTIONS_STORAGE_KEY =
  "oioi-codex:known-subscriptions:v1";

const MAX_KEYS_PER_OWNER = 200;

export interface DetectedSubscriptionEntry {
  key: string;
  legacyPrimaryKey?: string;
  id: number | null;
  title: string;
  remainingUsd: number;
  unlimitedQuota: boolean;
  usable: boolean;
}

export interface ReconcileSubscriptionsResult {
  newPlans: DetectedSubscriptionEntry[];
  seeded: boolean;
}

type StoredKnownSubscriptions = Record<string, string[]>;

let memoryFallbackStore: StoredKnownSubscriptions = {};

function hasLocalStorage(): boolean {
  try {
    return typeof window !== "undefined" && Boolean(window.localStorage);
  } catch {
    return false;
  }
}

function readStore(): StoredKnownSubscriptions {
  if (!hasLocalStorage()) {
    return { ...memoryFallbackStore };
  }
  try {
    const raw = window.localStorage.getItem(
      OIOI_KNOWN_SUBSCRIPTIONS_STORAGE_KEY,
    );
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const next: StoredKnownSubscriptions = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(v)) {
        next[k] = v.filter((item): item is string => typeof item === "string");
      }
    }
    return next;
  } catch {
    return {};
  }
}

function writeStore(store: StoredKnownSubscriptions): void {
  if (!hasLocalStorage()) {
    memoryFallbackStore = { ...store };
    return;
  }
  try {
    window.localStorage.setItem(
      OIOI_KNOWN_SUBSCRIPTIONS_STORAGE_KEY,
      JSON.stringify(store),
    );
  } catch {
    // 忽略存储空间不足或禁用 localStorage 的场景
  }
}

export function resolveSubscriptionOwnerKey(
  oioiUserId?: number | null,
  userId?: number | null,
  accountId?: number | null,
): string | null {
  if (typeof oioiUserId === "number" && oioiUserId > 0) {
    return `u:${oioiUserId}`;
  }
  if (typeof userId === "number" && userId > 0) {
    return `u:${userId}`;
  }
  if (typeof accountId === "number" && accountId > 0) {
    return `a:${accountId}`;
  }
  return null;
}

export function extractDetectedSubscriptions(
  subscription?: OiOiSubscriptionSummary | null,
): DetectedSubscriptionEntry[] | null {
  if (!subscription || subscription.unavailable) {
    return null;
  }

  const activeList = Array.isArray(subscription.activeSubscriptions)
    ? subscription.activeSubscriptions
    : [];

  if (activeList.length > 0) {
    const seen = new Set<string>();
    const entries: DetectedSubscriptionEntry[] = [];
    for (const item of activeList) {
      const key =
        item.id > 0
          ? `sub:${item.id}`
          : `plan:${item.planId}:${item.startTime}:${item.endTime}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const title = (item.planTitle || "").trim();
      const legacyPrimaryKey = `primary:${title}:${item.endTime || 0}`;
      const status = (item.status || "").trim().toLowerCase();
      const remainingUsd =
        typeof item.remainingUsd === "number" ? item.remainingUsd : 0;
      const totalUsd = typeof item.totalUsd === "number" ? item.totalUsd : 0;
      const usable =
        status !== "expired" &&
        (Boolean(item.unlimitedQuota) || totalUsd <= 0 || remainingUsd > 0);
      entries.push({
        key,
        legacyPrimaryKey,
        id: item.id > 0 ? item.id : null,
        title,
        remainingUsd,
        unlimitedQuota: Boolean(item.unlimitedQuota),
        usable,
      });
    }
    return entries;
  }

  if (subscription.hasActive) {
    const title = (subscription.primaryPlanTitle || "").trim();
    const endTime = subscription.primaryEndTime || 0;
    const remainingUsd =
      typeof subscription.remainingUsd === "number"
        ? subscription.remainingUsd
        : 0;
    const totalUsd =
      typeof subscription.totalUsd === "number" ? subscription.totalUsd : 0;
    const usable =
      Boolean(subscription.unlimitedQuota) || totalUsd <= 0 || remainingUsd > 0;
    return [
      {
        key: `primary:${title}:${endTime}`,
        id: null,
        title,
        remainingUsd,
        unlimitedQuota: Boolean(subscription.unlimitedQuota),
        usable,
      },
    ];
  }

  return [];
}

function mergeKnownKeys(existing: string[], incoming: string[]): string[] {
  const merged = [...existing];
  const seen = new Set(existing);
  for (const key of incoming) {
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(key);
    }
  }
  if (merged.length > MAX_KEYS_PER_OWNER) {
    return merged.slice(merged.length - MAX_KEYS_PER_OWNER);
  }
  return merged;
}

export function reconcileKnownSubscriptions(
  ownerKey: string | null,
  subscription: OiOiSubscriptionSummary | null | undefined,
  options: { mode: "detect" | "seed_only" | "absorb" },
): ReconcileSubscriptionsResult {
  if (!ownerKey) {
    return { newPlans: [], seeded: false };
  }
  const entries = extractDetectedSubscriptions(subscription);
  if (entries === null) {
    return { newPlans: [], seeded: false };
  }

  const store = readStore();
  const hasBaseline = Object.prototype.hasOwnProperty.call(store, ownerKey);
  const existingKeys = hasBaseline ? store[ownerKey] : [];
  const allCurrentKeys = entries.map((e) => e.key);

  if (options.mode === "seed_only") {
    if (hasBaseline) {
      return { newPlans: [], seeded: false };
    }
    store[ownerKey] = mergeKnownKeys([], allCurrentKeys);
    writeStore(store);
    return { newPlans: [], seeded: true };
  }

  if (options.mode === "absorb") {
    store[ownerKey] = mergeKnownKeys(existingKeys, allCurrentKeys);
    writeStore(store);
    return { newPlans: [], seeded: !hasBaseline };
  }

  // mode === "detect"
  if (!hasBaseline) {
    store[ownerKey] = mergeKnownKeys([], allCurrentKeys);
    writeStore(store);
    return { newPlans: [], seeded: true };
  }

  const knownSet = new Set(existingKeys);
  const newPlans = entries.filter((entry) => {
    if (!entry.usable) return false;
    if (knownSet.has(entry.key)) return false;
    if (entry.legacyPrimaryKey && knownSet.has(entry.legacyPrimaryKey)) {
      return false;
    }
    return true;
  });

  store[ownerKey] = mergeKnownKeys(existingKeys, allCurrentKeys);
  writeStore(store);
  return { newPlans, seeded: false };
}
