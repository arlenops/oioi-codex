import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { getVersion } from "@tauri-apps/api/app";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Github,
  Globe,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { toast } from "@/lib/toast";
import { providersApi, settingsApi } from "@/lib/api";
import { useUpdate } from "@/contexts/UpdateContext";
import { useSettings } from "@/hooks/useSettings";
import {
  WHATS_NEW_ENTRIES,
  entriesUpTo,
  resolveWhatsNewLanguage,
} from "@/lib/whatsNew";
import { extractErrorMessage } from "@/utils/errorUtils";
import { Switch } from "@/components/ui/switch";
import { HelpTip } from "@/components/ui/help-tip";
import { cn } from "@/lib/utils";

let updatePageVersionCache: string | null = null;

export function UpdatePage() {
  const { t, i18n } = useTranslation();
  const [version, setVersion] = useState<string | null>(
    () => updatePageVersionCache,
  );
  const [loadingVersion, setLoadingVersion] = useState(
    () => updatePageVersionCache === null,
  );
  const [isDownloading, setIsDownloading] = useState(false);

  const {
    hasUpdate,
    updateInfo,
    checkUpdate,
    resetDismiss,
    isChecking,
    autoUpdateSupported,
    autoUpdateDownloading,
    readyUpdate,
    refreshAutoUpdate,
    startAutoDownload,
  } = useUpdate();

  const { settings, isPortable, autoSaveSettings, updateSettings } =
    useSettings();
  const autoUpdateEnabled = settings?.autoUpdateEnabled ?? false;

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const v = await getVersion();
        updatePageVersionCache = v;
        if (active) setVersion(v);
      } catch (error) {
        console.error("[UpdatePage] Failed to load app version", error);
      } finally {
        if (active) setLoadingVersion(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleAutoUpdateChange = useCallback(
    async (enabled: boolean) => {
      if (!settings) return;
      const previous = settings.autoUpdateEnabled;
      updateSettings({ autoUpdateEnabled: enabled });
      try {
        await autoSaveSettings({ autoUpdateEnabled: enabled });
      } catch (error) {
        updateSettings({ autoUpdateEnabled: previous });
        toast.error(t("settings.saveFailedGeneric"), {
          description: extractErrorMessage(error) || undefined,
        });
        return;
      }
      await refreshAutoUpdate();
      providersApi.updateTrayMenu().catch(console.error);
      if (enabled) void startAutoDownload();
    },
    [
      autoSaveSettings,
      refreshAutoUpdate,
      settings,
      startAutoDownload,
      t,
      updateSettings,
    ],
  );

  const handleCheckOrInstall = useCallback(async () => {
    if (hasUpdate) {
      if (isPortable) {
        try {
          await settingsApi.openPortableUpdateDownload(
            updateInfo?.availableVersion ?? "",
          );
        } catch (error) {
          console.error("[UpdatePage] Portable update failed", error);
        }
        return;
      }

      setIsDownloading(true);
      try {
        resetDismiss();
        const installed = await settingsApi.installUpdateAndRestart();
        if (!installed) {
          toast.success(t("settings.upToDate"), { closeButton: true });
        }
      } catch (error) {
        console.error("[UpdatePage] Update failed", error);
        toast.error(t("settings.updateFailed"), {
          description: extractErrorMessage(error) || undefined,
          closeButton: true,
        });
        try {
          await settingsApi.checkUpdates();
        } catch (fallbackError) {
          console.error(
            "[UpdatePage] Failed to open fallback updater",
            fallbackError,
          );
        }
      } finally {
        setIsDownloading(false);
      }
      return;
    }

    try {
      const available = await checkUpdate();
      if (!available) {
        toast.success(t("settings.upToDate"), { closeButton: true });
      }
    } catch (error) {
      console.error("[UpdatePage] Check update failed", error);
      toast.error(t("settings.checkUpdateFailed"), {
        description: extractErrorMessage(error) || undefined,
        closeButton: true,
      });
    }
  }, [
    checkUpdate,
    hasUpdate,
    isPortable,
    resetDismiss,
    t,
    updateInfo?.availableVersion,
  ]);

  const handleOpenReleaseNotes = useCallback(async () => {
    const targetVersion = updateInfo?.availableVersion ?? version ?? "";
    const displayTag = targetVersion
      ? targetVersion.startsWith("v")
        ? targetVersion
        : `v${targetVersion}`
      : "";
    try {
      await settingsApi.openExternal(
        displayTag
          ? `https://github.com/arlenops/oioi-codex/releases/tag/${displayTag}`
          : "https://github.com/arlenops/oioi-codex/releases",
      );
    } catch (error) {
      console.error("[UpdatePage] Failed to open release notes", error);
      toast.error(t("settings.openReleaseNotesFailed"));
    }
  }, [t, updateInfo?.availableVersion, version]);

  const whatsNewLang = resolveWhatsNewLanguage(
    i18n.resolvedLanguage ?? i18n.language,
  );
  const recentEntries = useMemo(
    () =>
      version
        ? entriesUpTo(WHATS_NEW_ENTRIES, version)
        : WHATS_NEW_ENTRIES.filter((entry) => entry.items.length > 0),
    [version],
  );
  const currentEntry = recentEntries[0];
  const displayVersion = version ?? "0.3.0";

  return (
    <div
      id="main-content"
      className="min-h-0 flex-1 overflow-y-auto scroll-stable px-5 py-6 sm:px-7"
    >
      <div className="mx-auto w-full max-w-2xl space-y-5">
        <div>
          <h2 className="m-0 text-lg font-semibold tracking-tight text-[#0d0d0d] dark:text-white">
            {t("updatePage.title")}
          </h2>
          <p className="mt-0.5 text-xs text-[#6e6e6e] dark:text-[#999]">
            {t("updatePage.subtitle")}
          </p>
        </div>

        {/* Version Status Card */}
        <div className="space-y-4 rounded-2xl border border-black/[0.07] bg-[#f9f9f8] p-5 dark:border-white/[0.1] dark:bg-[#161616]">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-[#0d0d0d] dark:text-white">
                  OiOi-Codex
                </span>
                {loadingVersion ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#888]" />
                ) : hasUpdate && updateInfo ? (
                  <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 font-mono text-[11px] font-medium text-amber-700 dark:text-amber-300">
                    {t("updatePage.availableBadge", {
                      version: updateInfo.availableVersion,
                    })}
                  </span>
                ) : (
                  <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                    {t("updatePage.latestBadge", { version: displayVersion })}
                  </span>
                )}
              </div>
              <p className="text-xs text-[#6e6e6e] dark:text-[#999]">
                {autoUpdateEnabled && autoUpdateSupported
                  ? t("updatePage.autoUpdateOn")
                  : autoUpdateSupported
                    ? t("updatePage.autoUpdateOff")
                    : t("autoUpdate.unsupported")}
              </p>
            </div>

            <button
              type="button"
              onClick={() => void handleCheckOrInstall()}
              disabled={isChecking || isDownloading}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#0d0d0d] px-4 py-2 text-xs font-medium text-white transition-opacity hover:opacity-85 disabled:pointer-events-none disabled:opacity-50 dark:bg-white dark:text-[#0d0d0d]"
            >
              {isDownloading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>{t("settings.updating")}</span>
                </>
              ) : hasUpdate && updateInfo ? (
                <>
                  <Download className="h-3.5 w-3.5" />
                  <span>
                    {t("settings.updateTo", {
                      version: updateInfo.availableVersion,
                    })}
                  </span>
                </>
              ) : isChecking ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  <span>{t("settings.checking")}</span>
                </>
              ) : (
                <span>{t("settings.checkForUpdates")}</span>
              )}
            </button>
          </div>

          {hasUpdate && updateInfo && (
            <div className="space-y-1.5 border-t border-black/[0.06] pt-3 text-xs dark:border-white/[0.08]">
              {updateInfo.notes && (
                <p className="line-clamp-3 text-[#4a4a4a] dark:text-[#bbb]">
                  {updateInfo.notes}
                </p>
              )}
              {isPortable && (
                <p className="text-[#6e6e6e] dark:text-[#999]">
                  {t("settings.portableUpdateHint")}
                </p>
              )}
              {autoUpdateEnabled && autoUpdateSupported && !isPortable && (
                <>
                  {readyUpdate?.version === updateInfo.availableVersion ? (
                    <p className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>{t("autoUpdate.downloadedInline")}</span>
                    </p>
                  ) : autoUpdateDownloading ? (
                    <p className="flex items-center gap-1.5 text-[#6e6e6e] dark:text-[#999]">
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      <span>{t("autoUpdate.downloadingInline")}</span>
                    </p>
                  ) : null}
                </>
              )}
            </div>
          )}

          <div className="flex items-center justify-between gap-4 border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[#0d0d0d] dark:text-white">
              <span>{t("autoUpdate.toggle")}</span>
              <HelpTip title={t("autoUpdate.toggle")}>
                {t("autoUpdate.toggleHelp")}
              </HelpTip>
            </div>
            <Switch
              checked={autoUpdateEnabled && autoUpdateSupported}
              disabled={!autoUpdateSupported || !settings}
              onCheckedChange={(value) => void handleAutoUpdateChange(value)}
              aria-label={t("autoUpdate.toggle")}
            />
          </div>
        </div>

        {/* Changelog Card */}
        <div className="space-y-3 rounded-2xl border border-black/[0.07] bg-[#f9f9f8] p-5 dark:border-white/[0.1] dark:bg-[#161616]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#6e6e6e] dark:text-[#888]">
              {currentEntry
                ? t("updatePage.changelogTitle", {
                    version: currentEntry.version,
                  })
                : t("updatePage.recentReleases")}
            </span>
            <span className="font-mono text-[11px] text-[#888]">
              v{currentEntry?.version ?? displayVersion}
            </span>
          </div>

          {currentEntry && currentEntry.items.length > 0 ? (
            <ul className="list-inside list-disc space-y-2 text-xs leading-relaxed text-[#4a4a4a] dark:text-[#bbb]">
              {currentEntry.items.map((item, idx) => (
                <li key={idx}>{item[whatsNewLang]}</li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-[#6e6e6e] dark:text-[#999]">
              {t("updatePage.noChangelog")}
            </p>
          )}

          {recentEntries.length > 1 && (
            <div className="space-y-2.5 border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
              {recentEntries.slice(1, 3).map((entry) => (
                <div key={entry.version} className="space-y-1">
                  <div className="font-mono text-[11px] font-semibold text-[#5d5d5d] dark:text-[#aaa]">
                    v{entry.version}
                  </div>
                  <ul className="list-inside list-disc space-y-1 text-xs text-[#6e6e6e] dark:text-[#999]">
                    {entry.items.map((item, idx) => (
                      <li key={idx}>{item[whatsNewLang]}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
            <button
              type="button"
              onClick={() =>
                void settingsApi.openExternal(
                  "https://github.com/arlenops/oioi-codex",
                )
              }
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-medium text-[#0d0d0d] transition-colors hover:bg-black/[0.05] dark:bg-[#222222] dark:text-white dark:hover:bg-white/[0.12]",
                "border border-black/[0.08] dark:border-white/[0.1]",
              )}
            >
              <Github className="h-3.5 w-3.5" />
              <span>{t("settings.github")}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleOpenReleaseNotes()}
              className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.08] bg-white px-3 py-1.5 text-xs font-medium text-[#0d0d0d] transition-colors hover:bg-black/[0.05] dark:border-white/[0.1] dark:bg-[#222222] dark:text-white dark:hover:bg-white/[0.12]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>{t("settings.releaseNotes")}</span>
            </button>
            <button
              type="button"
              onClick={() =>
                void settingsApi.openExternal(
                  "https://github.com/farion1231/cc-switch",
                )
              }
              className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.08] bg-white px-3 py-1.5 text-xs font-medium text-[#0d0d0d] transition-colors hover:bg-black/[0.05] dark:border-white/[0.1] dark:bg-[#222222] dark:text-white dark:hover:bg-white/[0.12]"
            >
              <Globe className="h-3.5 w-3.5" />
              <span>{t("updatePage.basedOn")}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
