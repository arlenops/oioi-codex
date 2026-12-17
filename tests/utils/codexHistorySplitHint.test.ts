import { describe, it, expect, vi, beforeEach } from "vitest";
import type { TFunction } from "i18next";
import {
  codexHistorySplitToastExtras,
  showCodexUnifyMigrationFinished,
} from "@/utils/codexHistorySplitHint";

const warningMock = vi.fn();
const successMock = vi.fn();
const errorMock = vi.fn();
vi.mock("@/lib/toast", () => ({
  toast: {
    warning: (...args: unknown[]) => warningMock(...args),
    success: (...args: unknown[]) => successMock(...args),
    error: (...args: unknown[]) => errorMock(...args),
  },
}));

const t = ((key: string, options?: Record<string, unknown>) =>
  options && "count" in options
    ? `${key}:${String(options.previous)}:${String(options.count)}`
    : key) as unknown as TFunction;

describe("codexHistorySplitToastExtras", () => {
  beforeEach(() => {
    warningMock.mockReset();
    successMock.mockReset();
    errorMock.mockReset();
  });

  it("is one line on the success toast naming the locked group, without a button", () => {
    const extras = codexHistorySplitToastExtras(
      { previousBucket: "openai", currentBucket: "custom", lockedThreads: 12 },
      t,
    );
    expect(extras).toEqual({
      description:
        "notifications.codexHistorySplit.hint:notifications.codexHistorySplit.officialBucket:12",
      duration: 6000,
    });
    expect(warningMock).not.toHaveBeenCalled();
    expect(successMock).not.toHaveBeenCalled();

    const other = codexHistorySplitToastExtras(
      { previousBucket: "custom", currentBucket: "openai", lockedThreads: 3 },
      t,
    );
    expect(other.description).toContain("thirdPartyBucket:3");
  });

  it("attaches openUnifySettings action under proxy mode and goMigrateSession under direct mode", () => {
    const onOpenUnifySettings = vi.fn();
    const onOpenSessions = vi.fn();

    const proxyExtras = codexHistorySplitToastExtras(
      { previousBucket: "openai", currentBucket: "custom", lockedThreads: 4 },
      t,
      {
        isProxyTakeover: true,
        onOpenUnifySettings,
        onOpenSessions,
      },
    );
    expect(proxyExtras.duration).toBe(8000);
    expect(proxyExtras.action).toMatchObject({
      label: "notifications.codexHistorySplit.openUnifySettings",
    });
    (proxyExtras.action as unknown as { onClick: () => void }).onClick();
    expect(onOpenUnifySettings).toHaveBeenCalledTimes(1);
    expect(onOpenSessions).not.toHaveBeenCalled();

    const directExtras = codexHistorySplitToastExtras(
      { previousBucket: "custom", currentBucket: "openai", lockedThreads: 2 },
      t,
      {
        isProxyTakeover: false,
        onOpenUnifySettings,
        onOpenSessions,
      },
    );
    expect(directExtras.duration).toBe(8000);
    expect(directExtras.action).toMatchObject({
      label: "notifications.codexHistorySplit.goMigrateSession",
    });
    (directExtras.action as unknown as { onClick: () => void }).onClick();
    expect(onOpenSessions).toHaveBeenCalledTimes(1);
  });
});

describe("showCodexUnifyMigrationFinished", () => {
  beforeEach(() => {
    successMock.mockReset();
    errorMock.mockReset();
  });

  it("attaches restartCodex action when callback is provided", () => {
    const onRestartCodex = vi.fn();
    showCodexUnifyMigrationFinished(
      { migratedStateRows: 5, migratedJsonlFiles: 5, error: null },
      t,
      { onRestartCodex },
    );
    expect(successMock).toHaveBeenCalledWith(
      "notifications.codexHistorySplit.migrationFinished:undefined:5",
      expect.objectContaining({
        duration: 10000,
        closeButton: true,
        action: expect.objectContaining({
          label: "notifications.codexHistorySplit.restartCodex",
        }),
      }),
    );
    const toastOptions = successMock.mock.calls[0][1] as {
      action: { onClick: () => void };
    };
    toastOptions.action.onClick();
    expect(onRestartCodex).toHaveBeenCalledTimes(1);
  });

  it("tells the user how many sessions moved so they can restart Codex", () => {
    showCodexUnifyMigrationFinished(
      { migratedStateRows: 3986, migratedJsonlFiles: 3732, error: null },
      t,
    );
    expect(successMock).toHaveBeenCalledWith(
      "notifications.codexHistorySplit.migrationFinished:undefined:3986",
      expect.anything(),
    );
    expect(errorMock).not.toHaveBeenCalled();
  });

  it("falls back to the session file count when no state DB was read", () => {
    showCodexUnifyMigrationFinished(
      { migratedStateRows: 0, migratedJsonlFiles: 7 },
      t,
    );
    expect(successMock).toHaveBeenCalledWith(
      "notifications.codexHistorySplit.migrationFinished:undefined:7",
      expect.anything(),
    );
  });

  it("stays quiet when nothing was migrated", () => {
    showCodexUnifyMigrationFinished(
      { migratedStateRows: 0, migratedJsonlFiles: 0 },
      t,
    );
    expect(successMock).not.toHaveBeenCalled();
    expect(errorMock).not.toHaveBeenCalled();
  });

  it("reports a failure instead of a success", () => {
    showCodexUnifyMigrationFinished(
      { migratedStateRows: 0, migratedJsonlFiles: 0, error: "disk full" },
      t,
    );
    expect(errorMock).toHaveBeenCalledWith(
      "notifications.codexHistorySplit.migrationFailed",
      expect.anything(),
    );
    expect(successMock).not.toHaveBeenCalled();
  });
});
