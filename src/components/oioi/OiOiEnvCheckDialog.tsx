import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { listen } from "@tauri-apps/api/event";
import {
  Activity,
  Copy,
  Download,
  Loader2,
  Play,
  RefreshCw,
  X,
} from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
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

const ACTION_BTN_CLASS =
  "inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl border border-black/[0.10] bg-white px-3 py-1.5 text-[11px] font-semibold text-[#111827] shadow-[0_1px_2px_rgba(15,23,42,0.05)] transition-all hover:border-[#141417] hover:bg-[#141417] hover:text-white active:scale-95 disabled:cursor-wait disabled:opacity-65 dark:border-white/15 dark:bg-white/10 dark:text-white dark:hover:bg-white dark:hover:text-[#141417]";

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
  const tRef = useRef(t);
  tRef.current = t;
  const envReqSeqRef = useRef(0);
  const connReqSeqRef = useRef(0);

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
    const seq = ++envReqSeqRef.current;
    setChecking(true);
    setEnvError(null);
    try {
      const [envRes, installerRes] = await Promise.all([
        oioiAccountApi.checkEnvironment(),
        oioiAccountApi.getDesktopInstallerInfo().catch(() => null),
      ]);
      if (seq !== envReqSeqRef.current) return null;
      setEnvData(envRes);
      setInstallerInfo(installerRes);
      return { envRes, installerRes };
    } catch (err) {
      if (seq !== envReqSeqRef.current) return null;
      setEnvError(errMsg(err, tRef.current("oioiAccount.envCheckRunFailed")));
      return null;
    } finally {
      if (seq === envReqSeqRef.current) {
        setChecking(false);
      }
    }
  }, []);

  const runConnectivityCheck = useCallback(async (showToast: boolean) => {
    const seq = ++connReqSeqRef.current;
    setTestingConn(true);
    setConnError(null);
    try {
      const res = await oioiAccountApi.testConnectivity();
      if (seq !== connReqSeqRef.current) return null;
      setConnResult(res);
      if (showToast) {
        if (res.oioiService.ok && res.newapiGateway.ok) {
          toast.success(tRef.current("oioiAccount.envCheckConnAllOkToast"));
        } else {
          toast.error(tRef.current("oioiAccount.envCheckConnPartialFailToast"));
        }
      }
      return res;
    } catch (err) {
      if (seq !== connReqSeqRef.current) return null;
      setConnError(errMsg(err, tRef.current("oioiAccount.envCheckConnFailed")));
      return null;
    } finally {
      if (seq === connReqSeqRef.current) {
        setTestingConn(false);
      }
    }
  }, []);

  const handleRecheckAll = useCallback(async () => {
    const [envOutcome, connOutcome] = await Promise.all([
      runEnvCheck(),
      runConnectivityCheck(false),
    ]);
    const desktopOk = Boolean(
      envOutcome?.envRes.desktopApp?.installed &&
        envOutcome?.envRes.desktopApp?.hasBundledCodex,
    );
    const connOk = Boolean(
      connOutcome && connOutcome.oioiService.ok && connOutcome.newapiGateway.ok,
    );
    const issues = (desktopOk ? 0 : 1) + (connOk ? 0 : 1);
    if (issues === 0) {
      toast.success(tRef.current("oioiAccount.envCheckRecheckAllOkToast"));
    } else {
      toast.error(
        tRef.current("oioiAccount.envCheckRecheckIssuesToast", {
          count: issues,
        }),
      );
    }
  }, [runEnvCheck, runConnectivityCheck]);

  useEffect(() => {
    if (!open) return;
    void runEnvCheck();
    void runConnectivityCheck(false);
  }, [open, runEnvCheck, runConnectivityCheck]);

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
  const mirrorDownloadReady = Boolean(installerInfo?.available);
  const isIntelMacUnsupported = Boolean(
    envData &&
      !desktopAppInstalled &&
      envData.platform === "macos" &&
      envData.arch === "x86_64" &&
      !mirrorDownloadReady,
  );

  const connAllOk = Boolean(
    connResult &&
      connResult.oioiService.ok &&
      connResult.newapiGateway.ok &&
      !connError,
  );
  const connAbnormal = Boolean(connError) || Boolean(connResult && !connAllOk);
  const connLatencyMs = connResult
    ? connResult.newapiGateway.latencyMs || connResult.oioiService.latencyMs
    : 0;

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
        <DialogContent
          aria-describedby={undefined}
          data-testid="oioi-env-check-dialog"
          className="flex w-[calc(100%-24px)] max-w-[520px] flex-col gap-0 overflow-hidden rounded-[24px] border border-black/[0.08] bg-white p-0 shadow-2xl dark:border-white/10 dark:bg-[#1a1f2c] [&>button]:hidden"
        >
          {/* Header */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-black/[0.06] px-5 py-4 dark:border-white/[0.08]">
            <DialogTitle className="text-sm font-bold text-[#111827] dark:text-white sm:text-base">
              {t("oioiAccount.envCheckTitle")}
            </DialogTitle>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label={t("common.close")}
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-gray-400 transition-colors hover:bg-black/[0.06] hover:text-gray-600 dark:hover:bg-white/10 dark:hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Body — flex-auto + min-h-0 防止 macOS WebKit 下弹窗内容被压扁 */}
          <div className="min-h-0 flex-auto space-y-2.5 overflow-y-auto p-5 text-xs">
            {envError ? (
              <div className="rounded-xl border border-rose-500/25 bg-rose-500/[0.08] px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                {envError}
              </div>
            ) : null}

            {/* 1. GPT Desktop Client */}
            <div
              data-testid="env-check-desktop-card"
              className="rounded-2xl border border-black/[0.06] bg-[#f8f9fc] px-4 py-3.5 dark:border-white/[0.08] dark:bg-[#131722]"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 sm:flex-nowrap">
                <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                  <span className="font-semibold text-[#111827] dark:text-white">
                    {t("oioiAccount.envCheckDesktopAppTitle")}
                  </span>

                  {desktopAppInstalled && !desktopAppHasCodex ? (
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-amber-500/12 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-400/15 dark:text-amber-300">
                      <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                      <span>
                        {desktopApp?.version
                          ? t("oioiAccount.envCheckDesktopAppLegacy", {
                              version: desktopApp.version,
                            })
                          : t("oioiAccount.envCheckDesktopAppLegacyNoVer")}
                      </span>
                    </span>
                  ) : envData && !desktopAppInstalled ? (
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-rose-500/[0.08] px-2 py-0.5 text-[11px] font-medium text-rose-600 dark:bg-rose-400/15 dark:text-rose-300">
                      <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                      <span>{t("oioiAccount.envCheckDesktopAppMissing")}</span>
                    </span>
                  ) : null}
                </div>

                {checking && !envData ? (
                  <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[11px] font-medium text-[#6e6e73] dark:text-gray-400">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    <span>{t("oioiAccount.envCheckChecking")}</span>
                  </span>
                ) : desktopAppHasCodex ? (
                  <span
                    title={desktopApp?.path ?? undefined}
                    className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap font-mono text-[11px] font-semibold text-emerald-600 dark:text-emerald-400"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    <span>
                      {desktopApp?.version
                        ? t("oioiAccount.envCheckDesktopAppInstalled", {
                            version: desktopApp.version,
                          })
                        : t("oioiAccount.envCheckDesktopAppInstalledNoVer")}
                    </span>
                  </span>
                ) : desktopAppInstalled ? (
                  <button
                    type="button"
                    disabled={downloadingInstaller}
                    onClick={() => void handleDownloadInstaller()}
                    className={ACTION_BTN_CLASS}
                  >
                    {downloadingInstaller ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Download className="h-3 w-3" />
                    )}
                    <span>
                      {downloadingInstaller
                        ? t("oioiAccount.envCheckDownloadingChatGPT")
                        : t("oioiAccount.envCheckFastUpdateChatGPT")}
                    </span>
                  </button>
                ) : envData && !isIntelMacUnsupported ? (
                  <button
                    type="button"
                    disabled={downloadingInstaller}
                    onClick={() => void handleDownloadInstaller()}
                    className={ACTION_BTN_CLASS}
                  >
                    {downloadingInstaller ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Download className="h-3 w-3" />
                    )}
                    <span>
                      {downloadingInstaller
                        ? t("oioiAccount.envCheckDownloadingChatGPT")
                        : t("oioiAccount.envCheckFastDownloadChatGPT")}
                    </span>
                  </button>
                ) : null}
              </div>

              {isIntelMacUnsupported ? (
                <p className="mt-2.5 text-[11px] leading-relaxed text-[#6e6e73] dark:text-gray-400">
                  {t("oioiAccount.envCheckIntelMacUnsupported")}
                </p>
              ) : null}

              {desktopAppInstalled &&
              !desktopAppHasCodex &&
              !downloadingInstaller &&
              !downloadedInstaller &&
              !installerError ? (
                <p className="mt-2 text-[11px] leading-relaxed text-amber-700 dark:text-amber-300">
                  {t("oioiAccount.envCheckDesktopAppLegacyHint")}
                </p>
              ) : null}

              {downloadingInstaller ? (
                <div className="mt-2.5 space-y-1.5 rounded-xl border border-black/[0.06] bg-white/80 p-2.5 dark:border-white/[0.08] dark:bg-black/20">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#6e6e73] dark:text-gray-400">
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
                <p className="mt-2 text-[11px] text-rose-600 dark:text-rose-300">
                  {installerError}
                </p>
              ) : null}

              {downloadedInstaller && !downloadingInstaller ? (
                <div className="mt-2.5 space-y-1.5 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.07] p-2.5 text-[11px] text-[#111827] dark:bg-emerald-500/10 dark:text-gray-100">
                  <p className="font-medium text-emerald-700 dark:text-emerald-300">
                    {downloadedInstaller.reusedExisting
                      ? t("oioiAccount.envCheckDownloadReusedHint")
                      : t("oioiAccount.envCheckDownloadDoneHint")}
                  </p>
                  <p className="truncate font-mono text-[#6e6e73] dark:text-gray-400">
                    {t("oioiAccount.envCheckDownloadSavedPath", {
                      path: downloadedInstaller.filePath,
                    })}
                  </p>
                  {envData?.platform === "windows" &&
                  downloadedInstaller.filePath
                    .toLowerCase()
                    .endsWith(".msix") ? (
                    <div className="pt-1">
                      <p className="text-[#6e6e73] dark:text-gray-400">
                        {t("oioiAccount.envCheckMsixFallbackHint")}
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyCommand(
                            `Add-AppxPackage -Path '${powershellQuotedPath(downloadedInstaller.filePath)}'`,
                            "PowerShell",
                          )
                        }
                        className={`${ACTION_BTN_CLASS} mt-1.5`}
                      >
                        <Copy className="h-3 w-3" />
                        <span>{t("oioiAccount.envCheckCopyMsixCommand")}</span>
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>

            {/* 2. Service & Model Gateway Connectivity */}
            <div
              data-testid="env-check-conn-card"
              className="rounded-2xl border border-black/[0.06] bg-[#f8f9fc] px-4 py-3.5 dark:border-white/[0.08] dark:bg-[#131722]"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 sm:flex-nowrap">
                <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                  <span className="font-semibold text-[#111827] dark:text-white">
                    {t("oioiAccount.envCheckConnTitle")}
                  </span>

                  {connAbnormal ? (
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-rose-500/[0.08] px-2 py-0.5 text-[11px] font-medium text-rose-600 dark:bg-rose-400/15 dark:text-rose-300">
                      <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                      <span>{t("oioiAccount.envCheckConnAbnormal")}</span>
                    </span>
                  ) : !testingConn && !connResult ? (
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] font-medium text-[#6e6e73] dark:bg-white/10 dark:text-gray-300">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#9ca3af]" />
                      <span>{t("oioiAccount.envCheckConnPending")}</span>
                    </span>
                  ) : null}
                </div>

                {testingConn && !connResult && !connError ? (
                  <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[11px] font-medium text-[#6e6e73] dark:text-gray-400">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    <span>{t("oioiAccount.envCheckChecking")}</span>
                  </span>
                ) : connAllOk ? (
                  <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap font-mono text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    <span>
                      {t("oioiAccount.envCheckConnOkWithLatency", {
                        latency: connLatencyMs,
                      })}
                    </span>
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={testingConn}
                    onClick={() => void runConnectivityCheck(true)}
                    className={ACTION_BTN_CLASS}
                  >
                    {testingConn ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Activity className="h-3 w-3" />
                    )}
                    <span>
                      {testingConn
                        ? t("oioiAccount.envCheckConnTesting")
                        : t("oioiAccount.envCheckConnTestBtn")}
                    </span>
                  </button>
                )}
              </div>

              {connError ? (
                <p className="mt-2 text-[11px] text-rose-600 dark:text-rose-300">
                  {connError}
                </p>
              ) : null}

              {connResult && !connAllOk ? (
                <div className="mt-2.5 space-y-2 text-[11px]">
                  <div className="rounded-xl border border-black/[0.06] bg-white px-3 py-2 dark:border-white/[0.08] dark:bg-[#1a1f2c]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[#111827] dark:text-white">
                        {t("oioiAccount.envCheckOioiService")}
                      </span>
                      <span
                        className={`font-mono font-semibold ${
                          connResult.oioiService.ok
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-rose-600 dark:text-rose-300"
                        }`}
                      >
                        {connResult.oioiService.ok
                          ? t("oioiAccount.envCheckProbePass")
                          : t("oioiAccount.envCheckProbeFail")}{" "}
                        · {connResult.oioiService.latencyMs}ms
                      </span>
                    </div>
                    <p className="mt-0.5 text-[#6e6e73] dark:text-gray-400">
                      {sanitizeUpstreamBrandingText(
                        connResult.oioiService.detail,
                      )}
                    </p>
                  </div>

                  <div className="rounded-xl border border-black/[0.06] bg-white px-3 py-2 dark:border-white/[0.08] dark:bg-[#1a1f2c]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[#111827] dark:text-white">
                        {t("oioiAccount.envCheckNewApiGateway")}
                      </span>
                      <span
                        className={`font-mono font-semibold ${
                          connResult.newapiGateway.ok
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-rose-600 dark:text-rose-300"
                        }`}
                      >
                        {connResult.newapiGateway.ok
                          ? t("oioiAccount.envCheckProbePass")
                          : t("oioiAccount.envCheckProbeFail")}{" "}
                        · {connResult.newapiGateway.latencyMs}ms
                      </span>
                    </div>
                    <p className="mt-0.5 text-[#6e6e73] dark:text-gray-400">
                      {sanitizeUpstreamBrandingText(
                        connResult.newapiGateway.detail,
                      )}
                    </p>
                  </div>
                </div>
              ) : null}

              {connResult?.hasActiveSubscription === false && onOpenTopUp ? (
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300">
                  <span>{t("oioiAccount.envCheckNoSubHint")}</span>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenChange(false);
                      onOpenTopUp();
                    }}
                    className={ACTION_BTN_CLASS}
                  >
                    {IS_AGENT_EDITION
                      ? t("oioiAccount.activateWithCode")
                      : t("oioiAccount.subscribePlan")}
                  </button>
                </div>
              ) : null}
            </div>
          </div>

          {/* Footer */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] bg-[#f7f8fb] px-5 py-3.5 dark:border-white/[0.08] dark:bg-[#131722]">
            {desktopAppInstalled ? (
              <button
                type="button"
                disabled={checking || launchingDesktopApp}
                onClick={() => void handleOpenDesktopApp()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white/80 px-3 py-2 text-[11px] font-medium text-[#6e6e73] transition-colors hover:bg-black/[0.03] hover:text-[#111827] disabled:cursor-not-allowed disabled:opacity-55 dark:border-white/10 dark:bg-white/[0.04] dark:text-gray-300 dark:hover:bg-white/[0.08] dark:hover:text-white"
              >
                <Play className="h-3 w-3" />
                <span>
                  {launchingDesktopApp
                    ? t("oioiAccount.envCheckOpeningChatGPT")
                    : t("oioiAccount.envCheckOpenChatGPT")}
                </span>
              </button>
            ) : null}

            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                disabled={checking || testingConn}
                onClick={() => void handleRecheckAll()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-black/[0.05] px-3.5 py-2 text-xs font-semibold text-[#374151] transition-colors hover:bg-black/10 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-white/10 dark:text-gray-200 dark:hover:bg-white/15"
              >
                <RefreshCw
                  className={`h-3 w-3 ${checking || testingConn ? "animate-spin" : ""}`}
                />
                <span>{t("oioiAccount.envCheckRecheck")}</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                className="cursor-pointer rounded-xl bg-[#141417] px-4 py-2 text-xs font-bold text-white transition-opacity hover:opacity-90 dark:bg-white dark:text-[#141417]"
              >
                {t("oioiAccount.envCheckClose")}
              </button>
            </div>
          </div>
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
