import type {
  OiOiPortalBroadcast,
  OiOiPortalExpiredGroupNotice,
  OiOiPortalGroupInvite,
} from "@/lib/api/oioiAccount";

export const OIOI_ANNOUNCEMENT_STORAGE_KEY = "oioi-codex.announcement.seen.v1";
export const OIOI_GROUP_NOTICE_STORAGE_KEY = "oioi-codex.group-notice.seen.v1";
export const MAX_SEEN_FINGERPRINTS = 50;
export const MAX_SEEN_GROUP_NOTICES = 100;

export interface OiOiAnnouncementSeenRecord {
  maxSeenId: number;
  seenFingerprints: string[];
}

const EMPTY_RECORD: OiOiAnnouncementSeenRecord = {
  maxSeenId: 0,
  seenFingerprints: [],
};

/**
 * 内存兜底缓存：当 localStorage 不可用或写入抛异常时，保证当前会话内仍能去重。
 */
let memoryStore: Record<string, OiOiAnnouncementSeenRecord> = {};
let groupNoticeMemoryStore: Record<string, string[]> = {};

export function resetOiOiAnnouncementMemoryCacheForTests(): void {
  memoryStore = {};
  groupNoticeMemoryStore = {};
}

export function normalizeAnnouncementOrigin(origin?: string | null): string {
  const trimmed = (origin ?? "").trim().replace(/\/+$/, "").toLowerCase();
  return trimmed || "default";
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function buildAnnouncementFingerprint(
  item: Pick<OiOiPortalBroadcast, "id" | "title" | "content">,
): string {
  const normalizedTitle = (item.title ?? "").trim();
  const normalizedContent = (item.content ?? "").trim();
  return `${item.id}:${fnv1aHex(`${normalizedTitle}\n${normalizedContent}`)}`;
}

function isDisplayableBroadcast(item: OiOiPortalBroadcast): boolean {
  return Boolean((item.title ?? "").trim() || (item.content ?? "").trim());
}

function parseTimestamp(iso?: string | null): number {
  if (!iso) return Number.NaN;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export function selectLatestBroadcast(
  broadcasts: readonly OiOiPortalBroadcast[],
): OiOiPortalBroadcast | null {
  const valid = broadcasts.filter(isDisplayableBroadcast);
  if (valid.length === 0) return null;

  const sorted = [...valid].sort((a, b) => {
    const timeA = parseTimestamp(a.createdAt);
    const timeB = parseTimestamp(b.createdAt);
    if (Number.isFinite(timeA) && Number.isFinite(timeB) && timeA !== timeB) {
      return timeB - timeA;
    }
    const idA = Number.isFinite(a.id) ? a.id : 0;
    const idB = Number.isFinite(b.id) ? b.id : 0;
    return idB - idA;
  });

  return sorted[0] ?? null;
}

function sanitizeRecord(raw: unknown): OiOiAnnouncementSeenRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const rawMaxId = obj.maxSeenId;
  const maxSeenId =
    typeof rawMaxId === "number" && Number.isFinite(rawMaxId) && rawMaxId >= 0
      ? Math.floor(rawMaxId)
      : 0;
  const rawFingerprints = obj.seenFingerprints;
  const seenFingerprints = Array.isArray(rawFingerprints)
    ? rawFingerprints.filter((item): item is string => typeof item === "string")
    : [];
  return {
    maxSeenId,
    seenFingerprints: seenFingerprints.slice(-MAX_SEEN_FINGERPRINTS),
  };
}

function mergeRecords(
  base: OiOiAnnouncementSeenRecord,
  extra?: OiOiAnnouncementSeenRecord,
): OiOiAnnouncementSeenRecord {
  if (!extra) {
    return {
      maxSeenId: base.maxSeenId,
      seenFingerprints: [...base.seenFingerprints],
    };
  }
  const mergedSet = [...base.seenFingerprints];
  for (const fp of extra.seenFingerprints) {
    const idx = mergedSet.indexOf(fp);
    if (idx !== -1) mergedSet.splice(idx, 1);
    mergedSet.push(fp);
  }
  return {
    maxSeenId: Math.max(base.maxSeenId, extra.maxSeenId),
    seenFingerprints: mergedSet.slice(-MAX_SEEN_FINGERPRINTS),
  };
}

function readAllStorageRecords(): Record<string, OiOiAnnouncementSeenRecord> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(OIOI_ANNOUNCEMENT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, OiOiAnnouncementSeenRecord> = {};
    for (const [key, value] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      const sanitized = sanitizeRecord(value);
      if (sanitized) {
        result[key] = sanitized;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function readSeenAnnouncementRecord(
  origin?: string | null,
): OiOiAnnouncementSeenRecord {
  const key = normalizeAnnouncementOrigin(origin);
  const all = readAllStorageRecords();
  const stored = all[key];
  const fallback = memoryStore[key];
  if (stored) {
    return mergeRecords(stored, fallback);
  }
  if (fallback) {
    return {
      maxSeenId: fallback.maxSeenId,
      seenFingerprints: [...fallback.seenFingerprints],
    };
  }
  return { ...EMPTY_RECORD, seenFingerprints: [] };
}

export function pickUnseenAnnouncement(
  broadcasts: readonly OiOiPortalBroadcast[],
  origin?: string | null,
): OiOiPortalBroadcast | null {
  const latest = selectLatestBroadcast(broadcasts);
  if (!latest) return null;

  const record = readSeenAnnouncementRecord(origin);
  const fingerprint = buildAnnouncementFingerprint(latest);

  if (record.seenFingerprints.includes(fingerprint)) {
    return null;
  }

  const latestId = Number.isFinite(latest.id) ? latest.id : 0;
  if (latestId < record.maxSeenId) {
    return null;
  }

  return latest;
}

export function markAnnouncementSeen(
  origin: string | null | undefined,
  shown: OiOiPortalBroadcast,
  allBroadcasts: readonly OiOiPortalBroadcast[] = [],
): OiOiAnnouncementSeenRecord {
  const key = normalizeAnnouncementOrigin(origin);
  const prev = readSeenAnnouncementRecord(key);
  const shownId = Number.isFinite(shown.id) ? Math.floor(shown.id) : 0;
  const maxBroadcastId = allBroadcasts.reduce((max, item) => {
    const id = Number.isFinite(item.id) ? Math.floor(item.id) : 0;
    return id > max ? id : max;
  }, 0);
  const nextMaxId = Math.max(prev.maxSeenId, shownId, maxBroadcastId);

  const fingerprint = buildAnnouncementFingerprint(shown);
  const nextFingerprints = prev.seenFingerprints.filter(
    (fp) => fp !== fingerprint,
  );
  nextFingerprints.push(fingerprint);

  const nextRecord: OiOiAnnouncementSeenRecord = {
    maxSeenId: nextMaxId,
    seenFingerprints: nextFingerprints.slice(-MAX_SEEN_FINGERPRINTS),
  };

  memoryStore[key] = nextRecord;

  if (typeof window !== "undefined") {
    try {
      const all = readAllStorageRecords();
      all[key] = nextRecord;
      window.localStorage.setItem(
        OIOI_ANNOUNCEMENT_STORAGE_KEY,
        JSON.stringify(all),
      );
    } catch {
      // ignore storage errors in restricted environments
    }
  }

  return nextRecord;
}

function readAllGroupNoticeRecords(): Record<string, string[]> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(OIOI_GROUP_NOTICE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, string[]> = {};
    for (const [key, value] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      if (Array.isArray(value)) {
        result[key] = value
          .filter((item): item is string => typeof item === "string")
          .slice(-MAX_SEEN_GROUP_NOTICES);
      }
    }
    return result;
  } catch {
    return {};
  }
}

function readSeenGroupNoticeIds(origin?: string | null): string[] {
  const key = normalizeAnnouncementOrigin(origin);
  const stored = readAllGroupNoticeRecords()[key] ?? [];
  const fallback = groupNoticeMemoryStore[key] ?? [];
  const merged = [...stored];
  for (const id of fallback) {
    const idx = merged.indexOf(id);
    if (idx !== -1) merged.splice(idx, 1);
    merged.push(id);
  }
  return merged.slice(-MAX_SEEN_GROUP_NOTICES);
}

export function markGroupNoticeSeen(
  origin: string | null | undefined,
  noticeId: string,
): string[] {
  const cleanId = noticeId.trim();
  const key = normalizeAnnouncementOrigin(origin);
  const prev = readSeenGroupNoticeIds(key);
  if (!cleanId) return prev;
  const next = prev.filter((item) => item !== cleanId);
  next.push(cleanId);
  const capped = next.slice(-MAX_SEEN_GROUP_NOTICES);
  groupNoticeMemoryStore[key] = capped;

  if (typeof window !== "undefined") {
    try {
      const all = readAllGroupNoticeRecords();
      all[key] = capped;
      window.localStorage.setItem(
        OIOI_GROUP_NOTICE_STORAGE_KEY,
        JSON.stringify(all),
      );
    } catch {
      // ignore storage errors in restricted environments
    }
  }
  return capped;
}

export function pickUnseenGroupInvite(
  invites: readonly OiOiPortalGroupInvite[],
  origin?: string | null,
): OiOiPortalGroupInvite | null {
  if (!Array.isArray(invites) || invites.length === 0) return null;
  const seen = readSeenGroupNoticeIds(origin);
  const now = Date.now();
  for (const invite of invites) {
    if (!invite?.id || !invite?.groupNo) continue;
    if (seen.includes(invite.id)) continue;
    const exp = parseTimestamp(invite.expiresAt);
    if (Number.isFinite(exp) && exp <= now) continue;
    return invite;
  }
  return null;
}

export function pickUnseenExpiredGroupNotice(
  notices: readonly OiOiPortalExpiredGroupNotice[],
  origin?: string | null,
): OiOiPortalExpiredGroupNotice | null {
  if (!Array.isArray(notices) || notices.length === 0) return null;
  const seen = readSeenGroupNoticeIds(origin);
  for (const notice of notices) {
    if (!notice?.id || !notice?.groupNo) continue;
    if (seen.includes(notice.id)) continue;
    return notice;
  }
  return null;
}
