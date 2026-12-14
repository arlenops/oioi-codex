import { beforeEach, describe, expect, it, vi } from "vitest";

const warning = vi.fn();

vi.mock("@/lib/toast", () => ({
  toast: { warning, success: vi.fn(), error: vi.fn() },
}));

async function load() {
  vi.resetModules();
  const [{ i18nReady }, mod] = await Promise.all([
    import("@/i18n"),
    import("@/lib/backgroundTaskNotice"),
  ]);
  await i18nReady;
  return mod;
}

type Options = { action: { onClick: () => void }; description: string };
const lastOptions = () => warning.mock.calls.at(-1)?.[1] as Options;

describe("notifyBackgroundTaskFailed", () => {
  beforeEach(() => {
    warning.mockReset();
    localStorage.clear();
  });

  it("shows updateCheck failure at most once per launch and simplifies network error details", async () => {
    const { notifyBackgroundTaskFailed } = await load();
    notifyBackgroundTaskFailed("updateCheck", new Error("offline"));
    notifyBackgroundTaskFailed("updateCheck", new Error("offline"));

    const { default: i18n } = await import("@/i18n");
    expect(warning.mock.calls.map((call) => call[0])).toEqual([
      i18n.t("backgroundTask.updateCheckFailed.title"),
    ]);
    expect(lastOptions().description).toContain("offline");

    const next = await load();
    next.notifyBackgroundTaskFailed(
      "updateCheck",
      new Error(
        "error sending request for url (https://github.com/arlenops/oioi-codex/releases/latest.json)",
      ),
    );
    // 连接层失败的原文换成一句话
    expect(lastOptions().description).toContain(
      i18n.t("backgroundTask.networkError"),
    );
    expect(lastOptions().description).not.toContain("error sending request");
  });

  it("stays quiet in later launches after the user mutes the update check", async () => {
    const first = await load();
    first.notifyBackgroundTaskFailed("updateCheck", "offline");
    lastOptions().action.onClick();

    const next = await load();
    next.notifyBackgroundTaskFailed("updateCheck", "offline");
    expect(warning).toHaveBeenCalledTimes(1);
  });
});
