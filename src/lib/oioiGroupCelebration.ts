export const OIOI_GROUP_CELEBRATED_STORAGE_KEY =
  "oioi-codex.group-celebrated.v1";
export const OIOI_PENDING_LEADER_GROUPS_STORAGE_KEY =
  "oioi-codex.pending-leader-groups.v1";
export const PENDING_LEADER_GROUPS_EVENT = "oioi-pending-leader-groups-changed";
const MAX_STORED_GROUP_NOS = 100;

let celebratedMemory: string[] = [];
let pendingMemory: string[] = [];
let activeLeaderInviteDialogGroupNo: string | null = null;

function readStoredList(key: string, fallback: string[]): string[] {
  if (typeof window === "undefined") {
    return [...fallback];
  }
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) {
      return [...fallback];
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [...fallback];
    }
    const merged = parsed.filter(
      (item): item is string =>
        typeof item === "string" && item.trim().length > 0,
    );
    for (const item of fallback) {
      if (!merged.includes(item)) {
        merged.push(item);
      }
    }
    return merged.slice(-MAX_STORED_GROUP_NOS);
  } catch {
    return [...fallback];
  }
}

function writeStoredList(key: string, items: string[]): string[] {
  const deduped: string[] = [];
  for (const raw of items) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const idx = deduped.indexOf(trimmed);
    if (idx !== -1) {
      deduped.splice(idx, 1);
    }
    deduped.push(trimmed);
  }
  const bounded = deduped.slice(-MAX_STORED_GROUP_NOS);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(key, JSON.stringify(bounded));
    } catch {
      // ignore restricted storage failures
    }
  }
  return bounded;
}

function emitPendingChanged(): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new Event(PENDING_LEADER_GROUPS_EVENT));
  } catch {
    // ignore dispatch failures
  }
}

export function resetOiOiGroupCelebrationCacheForTests(): void {
  celebratedMemory = [];
  pendingMemory = [];
  activeLeaderInviteDialogGroupNo = null;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(OIOI_GROUP_CELEBRATED_STORAGE_KEY);
      window.localStorage.removeItem(OIOI_PENDING_LEADER_GROUPS_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}

export function setActiveLeaderInviteDialogGroupNo(
  groupNo: string | null,
): void {
  activeLeaderInviteDialogGroupNo = groupNo?.trim() || null;
}

export function getActiveLeaderInviteDialogGroupNo(): string | null {
  return activeLeaderInviteDialogGroupNo;
}

export function hasCelebratedGroupBuy(groupNo?: string | null): boolean {
  const trimmed = (groupNo ?? "").trim();
  if (!trimmed) return false;
  return readStoredList(
    OIOI_GROUP_CELEBRATED_STORAGE_KEY,
    celebratedMemory,
  ).includes(trimmed);
}

export function getPendingLeaderGroupBuyNos(): string[] {
  return readStoredList(OIOI_PENDING_LEADER_GROUPS_STORAGE_KEY, pendingMemory);
}

export function trackPendingLeaderGroupBuy(groupNo?: string | null): void {
  const trimmed = (groupNo ?? "").trim();
  if (!trimmed || hasCelebratedGroupBuy(trimmed)) return;
  const existing = getPendingLeaderGroupBuyNos();
  if (existing.includes(trimmed)) return;
  pendingMemory = writeStoredList(OIOI_PENDING_LEADER_GROUPS_STORAGE_KEY, [
    ...existing,
    trimmed,
  ]);
  emitPendingChanged();
}

export function untrackPendingLeaderGroupBuy(groupNo?: string | null): void {
  const trimmed = (groupNo ?? "").trim();
  if (!trimmed) return;
  const existing = getPendingLeaderGroupBuyNos();
  if (!existing.includes(trimmed)) return;
  pendingMemory = writeStoredList(
    OIOI_PENDING_LEADER_GROUPS_STORAGE_KEY,
    existing.filter((item) => item !== trimmed),
  );
  emitPendingChanged();
}

export function markGroupBuyCelebrated(groupNo?: string | null): void {
  const trimmed = (groupNo ?? "").trim();
  if (!trimmed) return;
  const existing = readStoredList(
    OIOI_GROUP_CELEBRATED_STORAGE_KEY,
    celebratedMemory,
  );
  if (!existing.includes(trimmed)) {
    celebratedMemory = writeStoredList(OIOI_GROUP_CELEBRATED_STORAGE_KEY, [
      ...existing,
      trimmed,
    ]);
  }
  untrackPendingLeaderGroupBuy(trimmed);
}
