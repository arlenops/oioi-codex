import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OiOiPortalBroadcast } from "@/lib/api/oioiAccount";
import {
  MAX_SEEN_FINGERPRINTS,
  OIOI_ANNOUNCEMENT_STORAGE_KEY,
  buildAnnouncementFingerprint,
  markAnnouncementSeen,
  normalizeAnnouncementOrigin,
  pickUnseenAnnouncement,
  readSeenAnnouncementRecord,
  resetOiOiAnnouncementMemoryCacheForTests,
  selectLatestBroadcast,
} from "@/lib/oioiAnnouncement";

const makeBroadcast = (
  id: number,
  overrides: Partial<OiOiPortalBroadcast> = {},
): OiOiPortalBroadcast => ({
  id,
  title: `公告 ${id}`,
  content: `正文 ${id}`,
  unread: true,
  createdAt: `2026-12-${String(Math.min(Math.max(id, 1), 28)).padStart(2, "0")}T10:00:00.000Z`,
  ...overrides,
});

describe("oioiAnnouncement", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetOiOiAnnouncementMemoryCacheForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("normalizes origin safely", () => {
    expect(normalizeAnnouncementOrigin("  HTTPS://OiOiArt.COM///  ")).toBe(
      "https://oioiart.com",
    );
    expect(normalizeAnnouncementOrigin("")).toBe("default");
    expect(normalizeAnnouncementOrigin(null)).toBe("default");
  });

  it("filters empty broadcasts and selects latest by createdAt then id", () => {
    expect(
      selectLatestBroadcast([
        makeBroadcast(1, { title: "   ", content: "  " }),
      ]),
    ).toBeNull();

    const byTime = selectLatestBroadcast([
      makeBroadcast(20, { createdAt: "2026-12-01T00:00:00.000Z" }),
      makeBroadcast(10, { createdAt: "2026-12-05T00:00:00.000Z" }),
    ]);
    expect(byTime?.id).toBe(10);

    const byIdWhenSameTime = selectLatestBroadcast([
      makeBroadcast(10, { createdAt: "2026-12-05T00:00:00.000Z" }),
      makeBroadcast(12, { createdAt: "2026-12-05T00:00:00.000Z" }),
    ]);
    expect(byIdWhenSameTime?.id).toBe(12);

    const byIdWhenInvalidTime = selectLatestBroadcast([
      makeBroadcast(5, { createdAt: "not-a-date" }),
      makeBroadcast(9, { createdAt: "2026-12-01T00:00:00.000Z" }),
    ]);
    expect(byIdWhenInvalidTime?.id).toBe(9);
  });

  it("picks only the latest unseen broadcast and does not backfill older ones after dismiss", () => {
    const broadcasts = [
      makeBroadcast(10),
      makeBroadcast(12),
      makeBroadcast(11),
    ];

    const first = pickUnseenAnnouncement(broadcasts, "https://oioiart.com");
    expect(first?.id).toBe(12);

    markAnnouncementSeen("https://oioiart.com", first!, broadcasts);

    expect(
      pickUnseenAnnouncement(broadcasts, "https://oioiart.com"),
    ).toBeNull();

    // 若最新公告被撤回/删除，更早的历史公告 id < maxSeenId 也不应重新弹出
    expect(
      pickUnseenAnnouncement(
        [makeBroadcast(10), makeBroadcast(11)],
        "https://oioiart.com",
      ),
    ).toBeNull();
  });

  it("shows again when a newer id arrives or the latest id content is edited", () => {
    const origin = "https://oioiart.com";
    const original = makeBroadcast(12, {
      title: "模型价格调整",
      content: "旧内容",
    });

    markAnnouncementSeen(origin, original, [original]);
    expect(pickUnseenAnnouncement([original], origin)).toBeNull();

    const edited = makeBroadcast(12, {
      title: "模型价格调整",
      content: "新内容",
    });
    expect(pickUnseenAnnouncement([edited], origin)?.content).toBe("新内容");

    markAnnouncementSeen(origin, edited, [edited]);
    expect(pickUnseenAnnouncement([edited], origin)).toBeNull();

    const newer = makeBroadcast(13, { title: "新增模型" });
    expect(pickUnseenAnnouncement([newer, edited], origin)?.id).toBe(13);
  });

  it("isolates seen records by origin", () => {
    const item = makeBroadcast(10);
    markAnnouncementSeen("https://oioiart.com/", item, [item]);

    expect(pickUnseenAnnouncement([item], "https://oioiart.com")).toBeNull();
    expect(pickUnseenAnnouncement([item], "https://www.oioiai.net")?.id).toBe(
      10,
    );
  });

  it("handles corrupted JSON and localStorage failures gracefully", () => {
    window.localStorage.setItem(OIOI_ANNOUNCEMENT_STORAGE_KEY, "{bad json");
    const item = makeBroadcast(8);
    expect(pickUnseenAnnouncement([item], "https://oioiart.com")?.id).toBe(8);

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });

    expect(pickUnseenAnnouncement([item], "https://oioiart.com")?.id).toBe(8);
    expect(() =>
      markAnnouncementSeen("https://oioiart.com", item, [item]),
    ).not.toThrow();
    // 写入失败后，当前会话仍通过内存兜底去重
    expect(pickUnseenAnnouncement([item], "https://oioiart.com")).toBeNull();
  });

  it("caps stored fingerprints to MAX_SEEN_FINGERPRINTS", () => {
    const origin = "https://oioiart.com";
    for (let i = 1; i <= MAX_SEEN_FINGERPRINTS + 10; i += 1) {
      const item = makeBroadcast(i);
      markAnnouncementSeen(origin, item, [item]);
    }
    const record = readSeenAnnouncementRecord(origin);
    expect(record.seenFingerprints).toHaveLength(MAX_SEEN_FINGERPRINTS);
    expect(record.maxSeenId).toBe(MAX_SEEN_FINGERPRINTS + 10);
    expect(record.seenFingerprints.at(-1)).toBe(
      buildAnnouncementFingerprint(makeBroadcast(MAX_SEEN_FINGERPRINTS + 10)),
    );
  });
});
