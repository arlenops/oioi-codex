import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { listen } from "@tauri-apps/api/event";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Copy,
  Download,
  Play,
  RefreshCw,
} from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { copyText } from "@/lib/clipboard";
import {
  DESKTOP_APP_NOT_INSTALLED_PREFIX,
  DESKTOP_INSTALLER_PROGRESS_EVENT,
  oioiAccountApi,
  type OiOiConnectivityCheckView,
  type OiOiDesktopInstallerDownloadResult,
  type OiOiDesktopInstallerInfo,
  type OiOiDesktopInstallerProgressEvent,
  type OiOiEnvironmentCheckView,
} from "@/lib/api/oioiAccount";
import { handleDesktopLaunchOutcome } from "@/components/oioi/desktopLaunchFeedback";
import { toast } from "@/lib/toast";
import { sanitizeUpstreamBrandingText } from "@/utils/errorUtils";
import { IS_AGENT_EDITION } from "@/config/edition";

interface OiOiEnvCheckDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  authenticated: boolean;
  onResyncConfig?: () => Promise<void> | void;
  onOpenTopUp?: () => void;
}

function errMsg(err: unknown, fallback: string): string {
  const raw =
    err instanceof Error && err.message.trim()
      ? err.message
      : typeof err === "string" && err.trim()
        ? err
        : fallback;
  const stripped = raw.startsWith(DESKTOP_APP_NOT_INSTALLED_PREFIX)
    ? raw.slice(DESKTOP_APP_NOT_INSTALLED_PREFIX.length).trim() || fallback
    : raw;
  return sanitizeUpstreamBrandingText(stripped);
}

function formatMegabytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function powershellQuotedPath(filePath: string): string {
  return filePath.replace(/'/g, "''");
}

export function OiOiEnvCheckDialog({
  open,
  onOpenChange,
  onOpenTopUp,
}: OiOiEnvCheckDialogProps) {
  const { t } = useTranslation();
  const [checking, setChecking] = useState(false);
  const [envData, setEnvData] = useState<OiOiEnvironmentCheckView | null>(null);
  const [envError, setEnvError] = useState<string | null>(null);

  const [testingConn, setTestingConn] = useState(false);
  const [connResult, setConnResult] =
    useState<OiOiConnectivityCheckView | null>(null);
  const [connError, setConnError] = useState<string | null>(null);
  const [launchingDesktopApp, setLaunchingDesktopApp] = useState(false);
  const [restartConfirmApp, setRestartConfirmApp] = useState<string | null>(
    null,
  );
  const [restartConfirmDetail, setRestartConfirmDetail] = useState<
    string | null
  >(null);
  const [installerInfo, setInstallerInfo] =
    useState<OiOiDesktopInstallerInfo | null>(null);
  const [downloadingInstaller, setDownloadingInstaller] = useState(false);
  const [installerProgress, setInstallerProgress] =
    useState<OiOiDesktopInstallerProgressEvent | null>(null);
  const [downloadedInstaller, setDownloadedInstaller] =
    useState<OiOiDesktopInstallerDownloadResult | null>(null);
  const [installerError, setInstallerError] = useState<string | null>(null);

  const runEnvCheck = useCallback(async () => {
    setChecking(true);
    setEnvError(null);
    try {
      const [envRes, installerRes] = await Promise.all([
        oioiAccountApi.checkEnvironment(),
        oioiAccountApi.getDesktopInstallerInfo().catch(() => null),
      ]);
      setEnvData(envRes);
      setInstallerInfo(installerRes);
    } catch (err) {
      setEnvError(errMsg(err, t("oioiAccount.envCheckRunFailed")));
    } finally {
      setChecking(false);
    }
  }, [t]);

  useEffect(() => {
    if (!open) return;
    void runEnvCheck();
  }, [open, runEnvCheck]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const unlistenInstallerPromise = listen<OiOiDesktopInstallerProgressEvent>(
      DESKTOP_INSTALLER_PROGRESS_EVENT,
      (event) => {
        if (!active || !event.payload) return;
        setInstallerProgress(event.payload);
      },
    );
    return () => {
      active = false;
      void unlistenInstallerPromise.then((unlisten) => unlisten());
    };
  }, [open]);

  const handleCopyCommand = async (cmd: string, label: string) => {
    try {
      await copyText(cmd);
      toast.success(t("oioiAccount.envCheckCopiedToast", { label }));
    } catch (err) {
      toast.error(errMsg(err, t("oioiAccount.envCheckCopyFailed")));
    }
  };

  const handleTestConnectivity = async () => {
    setTestingConn(true);
    setConnError(null);
    try {
      const res = await oioiAccountApi.testConnectivity();
      setConnResult(res);
      if (res.oioiService.ok && res.newapiGateway.ok) {
        toast.success(t("oioiAccount.envCheckConnAllOkToast"));
      } else {
        toast.error(t("oioiAccount.envCheckConnPartialFailToast"));
      }
    } catch (err) {
      setConnError(errMsg(err, t("oioiAccount.envCheckConnFailed")));
    } finally {
      setTestingConn(false);
    }
  };

  const handleOpenDesktopApp = async (forceRestart = false) => {
    if (launchingDesktopApp) return;
    setLaunchingDesktopApp(true);
    try {
      const res = await oioiAccountApi.openDesktopApp({ forceRestart });
      if (res.outcome !== "alreadyRunningNeedsRestart") {
        setRestartConfirmApp(null);
        setRestartConfirmDetail(null);
      }
      handleDesktopLaunchOutcome(res, t, (appName, detail) => {
        setRestartConfirmApp(appName);
        setRestartConfirmDetail(detail ?? null);
      });
    } catch (err) {
      setRestartConfirmApp(null);
      setRestartConfirmDetail(null);
      toast.error(errMsg(err, t("oioiAccount.launchAppFailed")));
    } finally {
      setLaunchingDesktopApp(false);
    }
  };

  const handleDownloadInstaller = async () => {
    if (downloadingInstaller) return;
    setDownloadingInstaller(true);
    setInstallerError(null);
    setDownloadedInstaller(null);
    setInstallerProgress({
      stage: "fetching_manifest",
      downloadedBytes: 0,
      totalBytes: installerInfo?.size ?? 0,
      percent: 0,
      version: installerInfo?.version ?? null,
    });
    try {
      const res = await oioiAccountApi.downloadDesktopInstaller();
      setDownloadedInstaller(res);
      toast.success(
        res.reusedExisting
          ? t("oioiAccount.envCheckDownloadReusedHint")
          : t("oioiAccount.envCheckDownloadSuccess"),
      );
    } catch (err) {
      const msg = errMsg(err, t("oioiAccount.envCheckDownloadFailed"));
      setInstallerError(msg);
      toast.error(msg);
    } finally {
      setDownloadingInstaller(false);
    }
  };

  const desktopApp = envData?.desktopApp;
  const desktopAppInstalled = Boolean(desktopApp?.installed);
  const desktopAppHasCodex = Boolean(
    desktopApp?.installed && desktopApp?.hasBundledCodex,
  );
  const allBasicsReady = desktopAppHasCodex;
  const mirrorDownloadReady = Boolean(installerInfo?.available);
  const downloadPercent = installerProgress
    ? Math.max(0, Math.min(100, Math.round(installerProgress.percent)))
    : 0;
  const downloadStageText = (() => {
    if (!installerProgress) return "";
    switch (installerProgress.stage) {
      case "fetching_manifest":
        return t("oioiAccount.envCheckDownloadStageFetching");
      case "downloading":
        return t("oioiAccount.envCheckDownloadStageDownloading", {
          downloaded: formatMegabytes(installerProgress.downloadedBytes),
          total: formatMegabytes(installerProgress.totalBytes),
          percent: downloadPercent,
        });
      case "verifying":
        return t("oioiAccount.envCheckDownloadStageVerifying");
      case "opening":
        return t("oioiAccount.envCheckDownloadStageOpening");
      default:
        return "";
    }
  })();

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-2xl" aria-describedby={undefined}>
          <DialogHeader>
            <div className="flex items-center justify-between gap-3">
              <div>
                <DialogTitle className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-primary" />
                  <span>{t("oioiAccount.envCheckTitle")}</span>
                </DialogTitle>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="rounded-full"
                disabled={checking}
                onClick={() => void runEnvCheck()}
              >
                <RefreshCw
                  className={`me-1.5 h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`}
                />
                {t("oioiAccount.envCheckRecheck")}
              </Button>
            </div>
          </DialogHeader>

          {/* flex-auto + min-h-0 防止 macOS WebKit 下弹窗内容被压扁 */}
          <div className="flex-auto min-h-0 space-y-3 overflow-y-auto px-6 py-2">
            {envError ? (
              <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {envError}
              </div>
            ) : null}

            {/* 1. ChatGPT Desktop App (Built-in Codex) */}
            <div className="rounded-2xl border border-black/[0.06] bg-[#f9f9f8] p-3.5 dark:border-white/[0.08] dark:bg-[#1c1c1c]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {desktopAppHasCodex ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  ) : (
                    <AlertCircle className="h-4 w-4 text-amber-500" />
                  )}
                  <span className="text-sm font-semibold text-fg-1">
                    {t("oioiAccount.envCheckDesktopAppTitle")}
                  </span>
                </div>
                {checking && !envData ? (
                  <Badge variant="outline">
                    {t("oioiAccount.envCheckChecking")}
                  </Badge>
                ) : desktopAppHasCodex ? (
                  <Badge
                    variant="outline"
                    className="border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                  >
                    {desktopApp?.version
                      ? t("oioiAccount.envCheckDesktopAppInstalled", {
                          version: desktopApp.version,
                        })
                      : t("oioiAccount.envCheckDesktopAppInstalledNoVer")}
                  </Badge>
                ) : desktopAppInstalled ? (
                  <Badge
                    variant="outline"
                    className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                  >
                    {desktopApp?.version
                      ? t("oioiAccount.envCheckDesktopAppLegacy", {
                          version: desktopApp.version,
                        })
                      : t("oioiAccount.envCheckDesktopAppLegacyNoVer")}
                  </Badge>
                ) : (
                  <Badge variant="destructive">
                    {t("oioiAccount.envCheckDesktopAppMissing")}
                  </Badge>
                )}
              </div>

              {desktopApp?.path ? (
                <p className="mt-1.5 truncate font-mono text-[11px] text-fg-2">
                  {t("oioiAccount.envCheckPathPrefix", {
                    path: desktopApp.path,
                  })}
                </p>
              ) : null}

              {desktopAppInstalled && !desktopAppHasCodex ? (
                <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-300">
                  {t("oioiAccount.envCheckDesktopAppLegacyHint")}
                </p>
              ) : null}

              {envData && !desktopAppInstalled ? (
                <p className="mt-1.5 text-xs text-fg-2">
                  {t("oioiAccount.envCheckDesktopAppMissingHint")}
                </p>
              ) : null}

              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {desktopAppInstalled ? (
                  <Button
                    type="button"
                    size="sm"
                    variant={desktopAppHasCodex ? "outline" : "neutral"}
                    disabled={launchingDesktopApp}
                    onClick={() => void handleOpenDesktopApp()}
                  >
                    <Play className="me-1.5 h-3.5 w-3.5" />
                    {launchingDesktopApp
                      ? t("oioiAccount.envCheckOpeningChatGPT")
                      : t("oioiAccount.envCheckOpenChatGPT")}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    disabled={downloadingInstaller}
                    onClick={() => void handleDownloadInstaller()}
                  >
                    <Download className="me-1.5 h-3.5 w-3.5" />
                    {downloadingInstaller
                      ? t("oioiAccount.envCheckDownloadingChatGPT")
                      : t("oioiAccount.envCheckFastDownloadChatGPT")}
                  </Button>
                )}

                {desktopAppInstalled && !desktopAppHasCodex ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={downloadingInstaller}
                    onClick={() => void handleDownloadInstaller()}
                  >
                    <Download className="me-1.5 h-3.5 w-3.5" />
                    {downloadingInstaller
                      ? t("oioiAccount.envCheckDownloadingChatGPT")
                      : t("oioiAccount.envCheckFastUpdateChatGPT")}
                  </Button>
                ) : null}

                {mirrorDownloadReady &&
                (!desktopAppInstalled || !desktopAppHasCodex) &&
                installerInfo?.version &&
                installerInfo?.size ? (
                  <span className="text-[11px] text-fg-2">
                    {t("oioiAccount.envCheckMirrorMeta", {
                      version: installerInfo.version,
                      size: formatMegabytes(installerInfo.size),
                    })}
                  </span>
                ) : null}
              </div>

              {downloadingInstaller ? (
                <div className="mt-2.5 space-y-1.5 rounded-xl border border-black/[0.06] bg-white/80 p-2.5 dark:border-white/[0.08] dark:bg-black/20">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-fg-2">
                    <span>
                      {downloadStageText ||
                        t("oioiAccount.envCheckDownloadingChatGPT")}
                    </span>
                    <span className="font-mono">{downloadPercent}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-[width] duration-150"
                      style={{ width: `${downloadPercent}%` }}
                    />
                  </div>
                </div>
              ) : null}

              {installerError && !downloadingInstaller ? (
                <p className="mt-2 text-xs text-destructive">
                  {installerError}
                </p>
              ) : null}

              {downloadedInstaller && !downloadingInstaller ? (
                <div className="mt-2.5 space-y-1.5 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.07] p-2.5 text-xs text-fg-1 dark:bg-emerald-500/10">
                  <p className="font-medium text-emerald-700 dark:text-emerald-300">
                    {downloadedInstaller.reusedExisting
                      ? t("oioiAccount.envCheckDownloadReusedHint")
                      : t("oioiAccount.envCheckDownloadDoneHint")}
                  </p>
                  <p className="truncate font-mono text-[11px] text-fg-2">
                    {t("oioiAccount.envCheckDownloadSavedPath", {
                      path: downloadedInstaller.filePath,
                    })}
                  </p>
                  {envData?.platform === "windows" &&
                  downloadedInstaller.filePath
                    .toLowerCase()
                    .endsWith(".msix") ? (
                    <div className="pt-1">
                      <p className="text-[11px] text-fg-2">
                        {t("oioiAccount.envCheckMsixFallbackHint")}
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="mt-1.5"
                        onClick={() =>
                          void handleCopyCommand(
                            `Add-AppxPackage -Path '${powershellQuotedPath(downloadedInstaller.filePath)}'`,
                            "PowerShell",
                          )
                        }
                      >
                        <Copy className="me-1.5 h-3.5 w-3.5" />
                        {t("oioiAccount.envCheckCopyMsixCommand")}
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>

            {/* 2. Connectivity Self-Check */}
            <div className="rounded-2xl border border-black/[0.06] bg-[#f9f9f8] p-3.5 dark:border-white/[0.08] dark:bg-[#1c1c1c]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {connResult ? (
                    connResult.oioiService.ok && connResult.newapiGateway.ok ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                    ) : (
                      <AlertCircle className="h-4 w-4 text-destructive" />
                    )
                  ) : (
                    <Activity className="h-4 w-4 text-primary" />
                  )}
                  <span className="text-sm font-semibold text-fg-1">
                    {t("oioiAccount.envCheckConnTitle")}
                  </span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={testingConn}
                  onClick={() => void handleTestConnectivity()}
                >
                  <RefreshCw
                    className={`me-1.5 h-3.5 w-3.5 ${testingConn ? "animate-spin" : ""}`}
                  />
                  {testingConn
                    ? t("oioiAccount.envCheckConnTesting")
                    : t("oioiAccount.envCheckConnTestBtn")}
                </Button>
              </div>

              {connError ? (
                <p className="mt-2 text-xs text-destructive">{connError}</p>
              ) : null}

              {connResult ? (
                <div className="mt-2.5 space-y-2 text-xs">
                  <div className="rounded-lg border border-border bg-surface px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-fg-1">
                        {t("oioiAccount.envCheckOioiService")}
                      </span>
                      <span className="font-mono text-[11px] text-fg-2">
                        {connResult.oioiService.ok
                          ? t("oioiAccount.envCheckProbePass")
                          : t("oioiAccount.envCheckProbeFail")}{" "}
                        · {connResult.oioiService.latencyMs}ms
                      </span>
                    </div>
                    <p className="mt-0.5 text-fg-2">
                      {sanitizeUpstreamBrandingText(
                        connResult.oioiService.detail,
                      )}
                    </p>
                  </div>

                  <div className="rounded-lg border border-border bg-surface px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-fg-1">
                        {t("oioiAccount.envCheckNewApiGateway")}
                      </span>
                      <span className="font-mono text-[11px] text-fg-2">
                        {connResult.newapiGateway.ok
                          ? t("oioiAccount.envCheckProbePass")
                          : t("oioiAccount.envCheckProbeFail")}{" "}
                        · {connResult.newapiGateway.latencyMs}ms
                      </span>
                    </div>
                    <p className="mt-0.5 text-fg-2">
                      {sanitizeUpstreamBrandingText(
                        connResult.newapiGateway.detail,
                      )}
                    </p>
                  </div>

                  {connResult.hasActiveSubscription === false && onOpenTopUp ? (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-amber-700 dark:text-amber-300">
                      <span>{t("oioiAccount.envCheckNoSubHint")}</span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          onOpenChange(false);
                          onOpenTopUp();
                        }}
                      >
                        {IS_AGENT_EDITION
                          ? t("oioiAccount.activateWithCode")
                          : t("oioiAccount.subscribePlan")}
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : (
                <p className="mt-2 text-xs text-fg-2">
                  {t("oioiAccount.envCheckConnIdleHint")}
                </p>
              )}
            </div>
          </div>

          <DialogFooter className="border-t border-border">
            <span className="me-auto text-[11px] text-fg-2">
              {allBasicsReady
                ? t("oioiAccount.envCheckFooterReadyDesktop")
                : t("oioiAccount.envCheckFooterPending")}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onOpenChange(false)}
            >
              {t("oioiAccount.envCheckClose")}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={checking || !desktopAppInstalled || launchingDesktopApp}
              onClick={() => void handleOpenDesktopApp()}
            >
              <Play className="me-1.5 h-3.5 w-3.5" />
              {launchingDesktopApp
                ? t("oioiAccount.envCheckOpeningChatGPT")
                : t("oioiAccount.envCheckOpenChatGPT")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        isOpen={Boolean(restartConfirmApp)}
        variant="info"
        zIndex="nested"
        pending={launchingDesktopApp}
        title={t("oioiAccount.launchAppRestartTitle", {
          app: restartConfirmApp ?? "ChatGPT",
        })}
        message={
          restartConfirmDetail?.trim() ||
          t("oioiAccount.launchAppRestartMessage", {
            app: restartConfirmApp ?? "ChatGPT",
          })
        }
        confirmText={t("oioiAccount.launchAppRestartConfirm")}
        onConfirm={() => {
          void handleOpenDesktopApp(true);
        }}
        onCancel={() => {
          if (!launchingDesktopApp) {
            setRestartConfirmApp(null);
            setRestartConfirmDetail(null);
          }
        }}
      />
    </>
  );
}
