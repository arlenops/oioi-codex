import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, ChevronDown, Loader2, Search } from "lucide-react";
import { toast } from "@/lib/toast";
import { sessionsApi } from "@/lib/api";
import type { SessionMeta } from "@/types";
import { restartCodexDesktop } from "@/components/oioi/desktopLaunchFeedback";
import {
  formatCodexBucketLabel,
  formatRelativeTime,
  formatSessionTitle,
  getCodexSessionBucket,
  getSessionKey,
  getSessionLastText,
  groupSessionsByProject,
  isArchivedSession,
  shortenHomePath,
  sortSessionsByTime,
} from "@/components/sessions/utils";
import { extractErrorMessage } from "@/utils/errorUtils";
import { cn } from "@/lib/utils";

export interface CodexInlineSessionsPanelProps {
  codexSessions: SessionMeta[];
  activeModeKind: "mirror" | "official";
  isLoading?: boolean;
}

function CodexMiniMark() {
  return (
    <svg
      className="h-3.5 w-3.5 shrink-0 opacity-80"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729z" />
    </svg>
  );
}

export function CodexInlineSessionsPanel({
  codexSessions,
  activeModeKind,
  isLoading = false,
}: CodexInlineSessionsPanelProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const [scope, setScope] = useState<"current" | "all">("current");
  const [sortMode, setSortMode] = useState<"project" | "time">("project");
  const [search, setSearch] = useState("");
  const [collapsedGroups, setCollapsedGroups] = useState<
    Record<string, boolean>
  >({});
  const [migratingKey, setMigratingKey] = useState<string | null>(null);

  const activeBucket: "custom" | "openai" =
    activeModeKind === "official" ? "openai" : "custom";

  const resolvedBucketOf = (session: SessionMeta): string =>
    getCodexSessionBucket(session) ?? "openai";

  const sortedAll = useMemo(
    () => sortSessionsByTime(codexSessions),
    [codexSessions],
  );

  const currentModeCount = useMemo(
    () =>
      sortedAll.filter((session) => resolvedBucketOf(session) === activeBucket)
        .length,
    [sortedAll, activeBucket],
  );

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return sortedAll.filter((session) => {
      if (scope === "current" && resolvedBucketOf(session) !== activeBucket) {
        return false;
      }
      if (!keyword) return true;
      const haystack = [
        formatSessionTitle(session),
        getSessionLastText(session),
        session.projectDir ?? "",
        session.sessionId,
      ]
        .join("\n")
        .toLowerCase();
      return haystack.includes(keyword);
    });
  }, [sortedAll, scope, activeBucket, search]);

  const projectGroups = useMemo(
    () =>
      groupSessionsByProject(
        filtered,
        t("sessionManager.unknownDirectory", { defaultValue: "未知目录" }),
        t("sessionManager.codexChats", { defaultValue: "Codex 聊天" }),
      ),
    [filtered, t],
  );

  const handleMigrateSession = async (session: SessionMeta) => {
    if (!session.sourcePath || migratingKey !== null) return;
    const key = getSessionKey(session);
    const sourceBucket = resolvedBucketOf(session);
    const targetProvider: "openai" | "custom" =
      sourceBucket === "custom" ? "openai" : "custom";
    setMigratingKey(key);
    try {
      const suffix = t("sessionManager.migratedTitleSuffix", {
        defaultValue: " (已迁移)",
      });
      const result = await sessionsApi.migrateCodexSession(
        session.sourcePath,
        suffix,
        targetProvider,
      );
      await queryClient.invalidateQueries({ queryKey: ["sessions"] });

      const targetLabel = formatCodexBucketLabel(result.targetModelProvider, t);
      const details: string[] = [
        t("sessionManager.migrateOriginalIntact", {
          defaultValue:
            "原对话已完整保留，请重启 Codex 客户端查看并继续新会话。",
        }),
      ];
      if (result.droppedOpaqueCompactions > 0) {
        details.push(
          t("sessionManager.migrateOpaqueCompactionNote", {
            defaultValue: "已跳过 {{count}} 段跨端不可解密压缩密文。",
            count: result.droppedOpaqueCompactions,
          }),
        );
      }
      if (result.stateDbWarning) {
        details.push(
          t("sessionManager.migrateStateDbWarning", {
            defaultValue: "会话文件已生成，但索引库写入受限：{{warning}}",
            warning: result.stateDbWarning,
          }),
        );
      }

      toast.success(
        t("codexMode.migrateSuccessToTarget", {
          defaultValue: "已无损克隆到目标模式（{{target}}）",
          target: targetLabel,
        }),
        {
          description: details.join(" "),
          duration: 10000,
          closeButton: true,
          action: {
            label: t("sessionManager.restartCodex", {
              defaultValue: "重启 Codex",
            }),
            onClick: () => void restartCodexDesktop(t),
          },
        },
      );
    } catch (error) {
      toast.error(
        t("sessionManager.migrateFailed", {
          defaultValue: "迁移会话失败：{{error}}",
          error:
            extractErrorMessage(error) ||
            t("common.unknown", { defaultValue: "未知" }),
        }),
      );
    } finally {
      setMigratingKey(null);
    }
  };

  const renderSessionRow = (session: SessionMeta) => {
    const key = getSessionKey(session);
    const bucket = resolvedBucketOf(session);
    const isMirror = bucket === "custom";
    const isMigrating = migratingKey === key;
    const archived = isArchivedSession(session);
    const title = formatSessionTitle(session);
    const lastText = getSessionLastText(session);
    const lastActive = session.lastActiveAt ?? session.createdAt;
    const canMigrate = Boolean(session.sourcePath);

    return (
      <div
        key={key}
        className={cn(
          "chat-log-row group flex flex-col justify-between gap-3 px-4 py-3.5 hover:bg-black/[0.025] dark:hover:bg-white/[0.035] sm:flex-row sm:items-center sm:px-5",
          isMigrating && "is-migrating",
        )}
      >
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-[13px] font-semibold text-[#1d1d1f] dark:text-white">
              {title}
            </span>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {lastText ? (
              <p className="max-w-full truncate text-xs text-[#6e6e73] dark:text-[#a1a1a6] sm:max-w-[520px] lg:max-w-[620px]">
                {t("sessionManager.lastPrefix", {
                  defaultValue: "最后：{{text}}",
                  text: lastText,
                })}
              </p>
            ) : null}
            {archived ? (
              <span className="inline-flex shrink-0 items-center rounded-full border border-black/[0.06] bg-black/[0.045] px-2 py-0.5 text-[10px] font-medium text-[#6e6e73] dark:border-white/[0.1] dark:bg-white/[0.08] dark:text-[#a1a1a6]">
                {t("sessionManager.archived", { defaultValue: "已归档" })}
              </span>
            ) : null}
            <span
              className={cn(
                "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-medium",
                isMirror
                  ? "border-amber-500/25 bg-amber-500/12 text-amber-700 dark:text-amber-300"
                  : "border-black/[0.07] bg-black/[0.05] text-[#515154] dark:border-white/[0.12] dark:bg-white/10 dark:text-[#d2d2d7]",
              )}
            >
              {formatCodexBucketLabel(bucket, t)}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
          <span className="whitespace-nowrap font-mono text-[11px] text-[#86868b]">
            {lastActive ? formatRelativeTime(lastActive, t) : ""}
          </span>
          {canMigrate ? (
            <button
              type="button"
              disabled={migratingKey !== null}
              onClick={() => void handleMigrateSession(session)}
              title={t("codexMode.migrateChatTooltip")}
              className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border border-black/[0.08] bg-white/85 px-2.5 py-1 text-[11px] font-medium text-[#1d1d1f] shadow-2xs transition-all hover:bg-[#1d1d1f] hover:text-white active:scale-95 disabled:pointer-events-none disabled:opacity-50 dark:border-white/[0.12] dark:bg-white/[0.08] dark:text-[#f5f5f7] dark:hover:bg-white dark:hover:text-[#1d1d1f]"
            >
              {isMigrating ? (
                <Loader2 className="h-3 w-3 animate-spin" strokeWidth={2} />
              ) : (
                <ArrowLeftRight className="h-3 w-3" strokeWidth={2} />
              )}
              <span>
                {isMirror
                  ? t("codexMode.migrateToOfficial")
                  : t("codexMode.migrateToMirror")}
              </span>
            </button>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-3.5 border-t border-black/[0.06] pt-4 dark:border-white/[0.08]">
      {/* Toolbar: Scope Filter + Search Input + Sort Toggle */}
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
        <div className="flex shrink-0 items-center gap-2">
          <div className="apple-pill-track inline-flex items-center rounded-xl p-1">
            <button
              type="button"
              aria-pressed={scope === "current"}
              onClick={() => setScope("current")}
              className={cn(
                "inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1 text-xs transition-all",
                scope === "current"
                  ? "bg-white/95 font-semibold text-[#1d1d1f] shadow-2xs dark:bg-white/15 dark:text-white"
                  : "font-medium text-[#6e6e73] hover:text-[#1d1d1f] dark:text-[#a1a1a6] dark:hover:text-white",
              )}
            >
              <CodexMiniMark />
              <span>
                {activeModeKind === "official"
                  ? t("codexMode.scopeOfficialSessions")
                  : t("codexMode.scopeMirrorSessions")}
              </span>
              <span className="font-mono text-[11px] opacity-75">
                {currentModeCount}
              </span>
            </button>
            <button
              type="button"
              aria-pressed={scope === "all"}
              onClick={() => setScope("all")}
              className={cn(
                "inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1 text-xs transition-all",
                scope === "all"
                  ? "bg-white/95 font-semibold text-[#1d1d1f] shadow-2xs dark:bg-white/15 dark:text-white"
                  : "font-medium text-[#6e6e73] hover:text-[#1d1d1f] dark:text-[#a1a1a6] dark:hover:text-white",
              )}
            >
              <span>{t("codexMode.scopeAll")}</span>
              <span className="font-mono text-[11px] opacity-75">
                {sortedAll.length}
              </span>
            </button>
          </div>
        </div>

        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#86868b]"
            strokeWidth={2}
          />
          <input
            type="text"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("codexMode.chatSearchPlaceholder")}
            aria-label={t("codexMode.chatSearchPlaceholder")}
            className="apple-inner-card h-9 w-full rounded-xl pl-9 pr-3.5 text-xs text-[#1d1d1f] placeholder:text-[#86868b] outline-none transition-colors focus:border-blue-500/60 dark:text-white dark:focus:border-blue-400/60"
          />
        </div>

        <div className="apple-pill-track inline-flex shrink-0 items-center self-start rounded-xl p-1 lg:self-auto">
          <button
            type="button"
            aria-pressed={sortMode === "time"}
            onClick={() => setSortMode("time")}
            className={cn(
              "cursor-pointer rounded-lg px-3 py-1 text-xs transition-all",
              sortMode === "time"
                ? "bg-white/95 font-semibold text-[#1d1d1f] shadow-2xs dark:bg-white/15 dark:text-white"
                : "font-medium text-[#6e6e73] hover:text-[#1d1d1f] dark:text-[#a1a1a6] dark:hover:text-white",
            )}
          >
            {t("codexMode.sortByTime")}
          </button>
          <button
            type="button"
            aria-pressed={sortMode === "project"}
            onClick={() => setSortMode("project")}
            className={cn(
              "cursor-pointer rounded-lg px-3 py-1 text-xs transition-all",
              sortMode === "project"
                ? "bg-white/95 font-semibold text-[#1d1d1f] shadow-2xs dark:bg-white/15 dark:text-white"
                : "font-medium text-[#6e6e73] hover:text-[#1d1d1f] dark:text-[#a1a1a6] dark:hover:text-white",
            )}
          >
            {t("codexMode.sortByProject")}
          </button>
        </div>
      </div>

      {/* Chat Logs Container */}
      <div className="apple-inner-card max-h-[420px] overflow-y-auto rounded-[20px]">
        {isLoading ? (
          <div className="flex items-center justify-center gap-2 p-8 text-xs text-[#86868b]">
            <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
            <span>
              {t("sessionManager.loadingSessions", {
                defaultValue: "正在扫描会话…",
              })}
            </span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="space-y-1.5 p-8 text-center">
            <div className="text-xs font-medium text-[#515154] dark:text-[#d2d2d7]">
              {t("codexMode.emptyChatLogsTitle")}
            </div>
            <p className="m-0 text-[11px] text-[#86868b]">
              {t("codexMode.emptyChatLogsDesc")}
            </p>
          </div>
        ) : sortMode === "time" ? (
          <div className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
            {filtered.map(renderSessionRow)}
          </div>
        ) : (
          projectGroups.map((group) => {
            const collapsed = Boolean(collapsedGroups[group.key]);
            const latestActive = group.sessions[0]
              ? (group.sessions[0].lastActiveAt ?? group.sessions[0].createdAt)
              : undefined;
            return (
              <div
                key={group.key}
                className="border-b border-black/[0.05] last:border-b-0 dark:border-white/[0.06]"
              >
                <button
                  type="button"
                  onClick={() =>
                    setCollapsedGroups((prev) => ({
                      ...prev,
                      [group.key]: !prev[group.key],
                    }))
                  }
                  className="flex w-full cursor-pointer items-center justify-between gap-3 bg-black/[0.03] px-4 py-2.5 transition-colors hover:bg-black/[0.045] dark:bg-white/[0.04] dark:hover:bg-white/[0.06]"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <ChevronDown
                      className={cn(
                        "h-3.5 w-3.5 shrink-0 text-[#86868b] transition-transform duration-200",
                        collapsed && "-rotate-90",
                      )}
                      strokeWidth={2}
                    />
                    <span className="shrink-0 text-xs font-semibold text-[#1d1d1f] dark:text-white">
                      {group.label}
                    </span>
                    {group.projectDir ? (
                      <span className="truncate font-mono text-xs text-[#86868b]">
                        {shortenHomePath(group.projectDir)}
                      </span>
                    ) : null}
                  </div>
                  <span className="shrink-0 whitespace-nowrap text-[11px] text-[#86868b]">
                    {t("codexMode.projectSessionsSummary", {
                      count: group.sessions.length,
                    })}
                    {latestActive
                      ? ` · ${formatRelativeTime(latestActive, t)}`
                      : ""}
                  </span>
                </button>
                {!collapsed ? (
                  <div className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                    {group.sessions.map(renderSessionRow)}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
