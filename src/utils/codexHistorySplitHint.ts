import type { TFunction } from "i18next";
import type { ExternalToast } from "sonner";
import { toast } from "@/lib/toast";
import type { CodexHistorySplitHint } from "@/lib/api/providers";

/** 后端 `codex-unify-migration-finished` 事件：开启统一后的后台迁入跑完了（或失败）。 */
export const CODEX_UNIFY_MIGRATION_FINISHED_EVENT =
  "codex-unify-migration-finished";

export interface CodexUnifyMigrationFinished {
  migratedStateRows: number;
  migratedJsonlFiles: number;
  error?: string | null;
}

export interface CodexHistorySplitToastOptions {
  isProxyTakeover?: boolean;
  onOpenSessions?: () => void;
  onOpenUnifySettings?: () => void;
}

/** 迁完才算数：此刻重启 Codex，原来锁住的旧会话才能继续。 */
export function showCodexUnifyMigrationFinished(
  payload: CodexUnifyMigrationFinished,
  t: TFunction,
  options?: { onRestartCodex?: () => void },
) {
  if (payload.error) {
    toast.error(
      t("notifications.codexHistorySplit.migrationFailed", {
        defaultValue:
          "迁入旧会话失败：{{error}}。下次启动 OiOi-Codex 会自动重试",
        error: payload.error,
      }),
      { duration: 10000, closeButton: true },
    );
    return;
  }
  // state DB 读不到时只剩 jsonl 的计数
  const count = payload.migratedStateRows || payload.migratedJsonlFiles;
  if (count <= 0) return;
  toast.success(
    t("notifications.codexHistorySplit.migrationFinished", {
      defaultValue: "已迁入 {{count}} 个旧会话，重启 Codex 后即可继续",
      count,
    }),
    {
      duration: 10000,
      closeButton: true,
      ...(options?.onRestartCodex
        ? {
            action: {
              label: t("notifications.codexHistorySplit.restartCodex", {
                defaultValue: "重启 Codex",
              }),
              onClick: options.onRestartCodex,
            },
          }
        : {}),
    },
  );
}

/**
 * Codex 切换跨了组（官方 openai ↔ 第三方 custom）、统一会话历史又关着时，在「切换成功」
 * 那条提示下面多一行：新版 Codex 只能继续当前组的会话，另一组只能查看，并按当前模式
 * 提供一键直达入口（代理路由 -> 开启统一历史；原生直连 -> 去会话页单会话迁移）。
 */
export function codexHistorySplitToastExtras(
  hint: CodexHistorySplitHint,
  t: TFunction,
  options?: CodexHistorySplitToastOptions,
): Pick<ExternalToast, "description" | "duration" | "action"> {
  const previous =
    hint.previousBucket === "openai"
      ? t("notifications.codexHistorySplit.officialBucket", {
          defaultValue: "官方订阅",
        })
      : t("notifications.codexHistorySplit.thirdPartyBucket", {
          defaultValue: "第三方供应商",
        });

  const action = options?.isProxyTakeover
    ? options.onOpenUnifySettings
      ? {
          label: t("notifications.codexHistorySplit.openUnifySettings", {
            defaultValue: "开启统一历史",
          }),
          onClick: options.onOpenUnifySettings,
        }
      : undefined
    : options?.onOpenSessions
      ? {
          label: t("notifications.codexHistorySplit.goMigrateSession", {
            defaultValue: "去会话页迁移",
          }),
          onClick: options.onOpenSessions,
        }
      : undefined;

  return {
    description: t("notifications.codexHistorySplit.hint", {
      defaultValue: "之前在{{previous}}下的 {{count}} 个会话现在只能查看",
      previous,
      count: hint.lockedThreads,
    }),
    duration: action ? 8000 : 6000,
    ...(action ? { action } : {}),
  };
}
