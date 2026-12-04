import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { listen } from "@tauri-apps/api/event";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Info,
  Play,
  RefreshCw,
  Terminal,
  Wrench,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { providersApi, settingsApi } from "@/lib/api";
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
import { toast } from "@/lib/toast";
import type { ToolVersion } from "@/components/apps/useToolManagement";
import { isUpdateAvailable } from "@/lib/version";

interface OiOiEnvCheckDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  authenticated: boolean;
  onResyncConfig?: () => Promise<void> | void;
  onOpenTopUp?: () => void;
}

interface ToolLifecycleProgressEvent {
  tools?: string[];
  stage?: string;
  line?: string;
}

function errMsg(err: unknown, fallback: string): string {
  const raw =
    err instanceof Error && err.message.trim()
      ? err.message
      : typeof err === "string" && err.trim()
        ? err
        : fallback;
  return raw.startsWith(DESKTOP_APP_NOT_INSTALLED_PREFIX)
    ? raw.slice(DESKTOP_APP_NOT_INSTALLED_PREFIX.length).trim() || fallback
    : raw;
}

function formatMegabytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function powershellQuotedPath(filePath: string): string {
  return filePath.replace(/'/g, "''");
}

const CHATGPT_DOWNLOAD_URL = "https://chatgpt.com/download";
const CHATGPT_WINGET_COMMAND = "winget install --id 9PLM9XGG6VKS -s msstore";

function nodeInstallHint(platform: string): { label: string; command: string } {
  switch (platform) {
    case "windows":
      return {
        label: "Windows (winget)",
        command: "winget install OpenJS.NodeJS.LTS",
      };
    case "macos":
      return {
        label: "macOS (Homebrew)",
        command: "brew install node",
      };
    default:
      return {
        label: "Linux (NodeSource LTS)",
        command:
          "curl -fsSL https://deb.nodesource.com/setup_lts.x | sudo -E bash - && sudo apt-get install -y nodejs",
      };
  }
}

export function OiOiEnvCheckDialog({
  open,
  onOpenChange,
  authenticated,
  onResyncConfig,
  onOpenTopUp,
}: OiOiEnvCheckDialogProps) {
  const { t } = useTranslation();
  const [checking, setChecking] = useState(false);
  const [envData, setEnvData] = useState<OiOiEnvironmentCheckView | null>(null);
  const [envError, setEnvError] = useState<string | null>(null);
  const [codexTool, setCodexTool] = useState<ToolVersion | null>(null);

  const [installingCodex, setInstallingCodex] = useState(false);
  const [installProgressLine, setInstallProgressLine] = useState<string | null>(
    null,
  );
  const [syncingCfg, setSyncingCfg] = useState(false);

  const [testingConn, setTestingConn] = useState(false);
  const [connResult, setConnResult] =
    useState<OiOiConnectivityCheckView | null>(null);
  const [connError, setConnError] = useState<string | null>(null);
  const [launchingTerminal, setLaunchingTerminal] = useState(false);
  const [launchingDesktopApp, setLaunchingDesktopApp] = useState(false);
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
      const [envRes, toolRes, installerRes] = await Promise.all([
        oioiAccountApi.checkEnvironment(),
        settingsApi.getToolVersions(["codex"]).catch(() => [] as ToolVersion[]),
        oioiAccountApi.getDesktopInstallerInfo().catch(() => null),
      ]);
      setEnvData(envRes);
      setCodexTool(toolRes[0] ?? null);
      setInstallerInfo(installerRes);
    } catch (err) {
      setEnvError(errMsg(err, "执行本机环境体检失败"));
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void runEnvCheck();
  }, [open, runEnvCheck]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const unlistenPromise = listen<ToolLifecycleProgressEvent>(
      "tool-lifecycle-progress",
      (event) => {
        if (!active) return;
        const payload = event.payload;
        if (!payload?.tools?.includes("codex")) return;
        if (payload.stage === "queued") {
          setInstallProgressLine("正在排队等待前一个安装任务结束...");
        } else if (payload.stage === "running") {
          setInstallProgressLine("正在执行官方/npm 安装脚本...");
        } else if (payload.line) {
          setInstallProgressLine(payload.line);
        }
      },
    );
    const unlistenInstallerPromise = listen<OiOiDesktopInstallerProgressEvent>(
      DESKTOP_INSTALLER_PROGRESS_EVENT,
      (event) => {
        if (!active || !event.payload) return;
        setInstallerProgress(event.payload);
      },
    );
    return () => {
      active = false;
      void unlistenPromise.then((unlisten) => unlisten());
      void unlistenInstallerPromise.then((unlisten) => unlisten());
    };
  }, [open]);

  const handleCopyCommand = async (cmd: string, label: string) => {
    try {
      await copyText(cmd);
      toast.success(`已复制${label}`);
    } catch (err) {
      toast.error(errMsg(err, "复制到剪贴板失败"));
    }
  };

  const handleInstallOrUpdateCodex = async (action: "install" | "update") => {
    setInstallingCodex(true);
    setInstallProgressLine(
      action === "install"
        ? "准备安装 @openai/codex..."
        : "准备升级 Codex CLI...",
    );
    try {
      await settingsApi.runToolLifecycleAction(["codex"], action);
      toast.success(
        action === "install"
          ? "Codex CLI 安装完成"
          : "Codex CLI 已更新至最新版本",
      );
      await runEnvCheck();
    } catch (err) {
      toast.error(
        errMsg(
          err,
          action === "install" ? "安装 Codex CLI 失败" : "升级 Codex CLI 失败",
        ),
      );
    } finally {
      setInstallingCodex(false);
      setInstallProgressLine(null);
    }
  };

  const handleTestConnectivity = async () => {
    setTestingConn(true);
    setConnError(null);
    try {
      const res = await oioiAccountApi.testConnectivity();
      setConnResult(res);
      if (res.oioiService.ok && res.newapiGateway.ok) {
        toast.success("OiOi 生态与 New API 网关连通性均正常");
      } else {
        toast.error("检测到部分链路异常，请查看诊断详情");
      }
    } catch (err) {
      setConnError(errMsg(err, "连通性测试失败"));
    } finally {
      setTestingConn(false);
    }
  };

  const handleResync = async () => {
    if (!onResyncConfig) return;
    setSyncingCfg(true);
    try {
      await onResyncConfig();
      await runEnvCheck();
    } finally {
      setSyncingCfg(false);
    }
  };

  const handleLaunchTerminal = async () => {
    setLaunchingTerminal(true);
    try {
      await providersApi.openTerminal("oioi-managed", "codex");
      toast.success(t("oioiAccount.envCheckTerminalOpened"));
    } catch (err) {
      toast.error(errMsg(err, t("oioiAccount.envCheckTerminalOpenFailed")));
    } finally {
      setLaunchingTerminal(false);
    }
  };

  const handleOpenDesktopApp = async () => {
    setLaunchingDesktopApp(true);
    try {
      const appName = await oioiAccountApi.openDesktopApp();
      toast.success(t("oioiAccount.launchAppSuccess", { app: appName }));
    } catch (err) {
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

  const codexVersion = codexTool?.version ?? envData?.codexCliVersion ?? null;
  const codexBroken = Boolean(codexTool?.installed_but_broken);
  const codexHasUpdate =
    !codexBroken &&
    Boolean(codexVersion) &&
    isUpdateAvailable(codexVersion, codexTool?.latest_version ?? null);
  const nodeBlocked = codexTool?.update_blocked_by_node ?? null;

  const desktopApp = envData?.desktopApp;
  const desktopSupported = desktopApp
    ? desktopApp.supported
    : envData?.platform !== "linux";
  const desktopAppInstalled = Boolean(desktopApp?.installed);
  const desktopAppHasCodex = Boolean(
    desktopApp?.installed && desktopApp?.hasBundledCodex,
  );

  const configOk = Boolean(
    envData?.codexConfig.configTomlValid &&
      envData?.codexConfig.authJsonExists &&
      envData?.codexConfig.hasApiKey,
  );
  const codexCliOk = Boolean(codexVersion) && !codexBroken;
  const allBasicsReady = Boolean(
    (desktopSupported ? desktopAppHasCodex : codexCliOk) && configOk,
  );
  const hint = nodeInstallHint(envData?.platform || "macos");
  const installerFallbackUrl =
    installerInfo?.fallbackUrl || CHATGPT_DOWNLOAD_URL;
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <div className="flex items-center justify-between gap-3">
            <div>
              <DialogTitle className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-primary" />
                <span>{t("oioiAccount.envCheckTitle")}</span>
              </DialogTitle>
              <DialogDescription className="mt-1">
                {t("oioiAccount.envCheckDesc")}
              </DialogDescription>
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

          {/* 1. Node.js & npm (optional for desktop app users) */}
          <div className="rounded-2xl border border-black/[0.06] bg-[#f9f9f8] p-3.5 dark:border-white/[0.08] dark:bg-[#1c1c1c]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {envData?.node.meetsMinimum ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                ) : (
                  <Info className="h-4 w-4 text-fg-3" />
                )}
                <span className="text-sm font-semibold text-fg-1">
                  {t("oioiAccount.envCheckNodeTitle")}
                </span>
                <Badge
                  variant="secondary"
                  className="rounded-full text-[10px] font-normal"
                >
                  {t("oioiAccount.envCheckOptionalBadge")}
                </Badge>
              </div>
              {checking && !envData ? (
                <Badge variant="outline">
                  {t("oioiAccount.envCheckChecking")}
                </Badge>
              ) : envData?.node.meetsMinimum ? (
                <Badge
                  variant="outline"
                  className="border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                >
                  Node v{envData.node.version}
                  {envData.npm.version ? ` · npm ${envData.npm.version}` : ""}
                </Badge>
              ) : envData?.node.installed ? (
                <Badge variant="secondary">
                  {t("oioiAccount.envCheckNodeLowVersion", {
                    version: envData.node.version || "?",
                  })}
                </Badge>
              ) : (
                <Badge variant="secondary">
                  {t("oioiAccount.envCheckNodeMissingOptional")}
                </Badge>
              )}
            </div>

            {envData?.node.path ? (
              <p className="mt-1.5 truncate font-mono text-[11px] text-fg-2">
                {t("oioiAccount.envCheckPathPrefix", {
                  path: envData.node.path,
                })}
              </p>
            ) : null}

            {envData && !envData.node.meetsMinimum ? (
              <div className="mt-2 space-y-2">
                <p className="text-xs text-fg-2">
                  {t("oioiAccount.envCheckNodeOptionalHint")}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void settingsApi.openExternal(
                        "https://nodejs.org/zh-cn/download",
                      )
                    }
                  >
                    <Download className="me-1.5 h-3.5 w-3.5" />
                    {t("oioiAccount.envCheckDownloadNode")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      void handleCopyCommand(hint.command, hint.label)
                    }
                  >
                    <Copy className="me-1.5 h-3.5 w-3.5" />
                    {t("oioiAccount.envCheckCopyCommand", {
                      label: hint.label,
                    })}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>

          {/* 2. ChatGPT Desktop App (macOS / Windows) or Codex CLI fallback (Linux) */}
          {desktopSupported ? (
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
                ) : mirrorDownloadReady ? (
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
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() =>
                      void settingsApi.openExternal(installerFallbackUrl)
                    }
                  >
                    <Download className="me-1.5 h-3.5 w-3.5" />
                    {t("oioiAccount.envCheckDownloadChatGPT")}
                  </Button>
                )}

                {!desktopAppInstalled && mirrorDownloadReady ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void settingsApi.openExternal(installerFallbackUrl)
                    }
                  >
                    <ExternalLink className="me-1.5 h-3.5 w-3.5" />
                    {t("oioiAccount.envCheckOfficialDownload")}
                  </Button>
                ) : null}

                {desktopAppInstalled && !desktopAppHasCodex ? (
                  mirrorDownloadReady ? (
                    <>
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
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          void settingsApi.openExternal(installerFallbackUrl)
                        }
                      >
                        <ExternalLink className="me-1.5 h-3.5 w-3.5" />
                        {t("oioiAccount.envCheckOfficialDownload")}
                      </Button>
                    </>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        void settingsApi.openExternal(installerFallbackUrl)
                      }
                    >
                      <ExternalLink className="me-1.5 h-3.5 w-3.5" />
                      {t("oioiAccount.envCheckUpdateChatGPT")}
                    </Button>
                  )
                ) : null}

                {!desktopAppInstalled && envData?.platform === "windows" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      void handleCopyCommand(CHATGPT_WINGET_COMMAND, "winget")
                    }
                  >
                    <Copy className="me-1.5 h-3.5 w-3.5" />
                    {t("oioiAccount.envCheckCopyWinget")}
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

              {/* 可选 Codex CLI 兼容提示 */}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] pt-2 text-[11px] text-fg-2 dark:border-white/[0.08]">
                <span>{t("oioiAccount.envCheckCliOptionalLabel")}</span>
                <span className="font-mono">
                  {codexCliOk && codexVersion
                    ? t("oioiAccount.envCheckCodexReady", {
                        version: codexVersion,
                      })
                    : codexBroken
                      ? t("oioiAccount.envCheckCodexBroken")
                      : t("oioiAccount.envCheckCliOptionalMissing")}
                </span>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-black/[0.06] bg-[#f9f9f8] p-3.5 dark:border-white/[0.08] dark:bg-[#1c1c1c]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {codexCliOk ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  ) : (
                    <AlertCircle className="h-4 w-4 text-amber-500" />
                  )}
                  <span className="text-sm font-semibold text-fg-1">
                    {t("oioiAccount.envCheckCodexTitle")}
                  </span>
                </div>
                {checking && !envData ? (
                  <Badge variant="outline">
                    {t("oioiAccount.envCheckChecking")}
                  </Badge>
                ) : codexBroken ? (
                  <Badge variant="destructive">
                    {t("oioiAccount.envCheckCodexBroken")}
                  </Badge>
                ) : codexVersion ? (
                  <Badge
                    variant="outline"
                    className="border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                  >
                    {codexHasUpdate && codexTool?.latest_version
                      ? t("oioiAccount.envCheckCodexUpdateTo", {
                          version: codexVersion,
                          latest: codexTool.latest_version,
                        })
                      : t("oioiAccount.envCheckCodexReady", {
                          version: codexVersion,
                        })}
                  </Badge>
                ) : (
                  <Badge variant="destructive">
                    {t("oioiAccount.envCheckCodexMissing")}
                  </Badge>
                )}
              </div>

              {codexTool?.error ? (
                <p className="mt-1.5 text-xs text-destructive">
                  {codexTool.error}
                </p>
              ) : null}

              {installProgressLine ? (
                <div className="mt-2 flex items-center gap-2 rounded-lg border border-border bg-surface px-2.5 py-1.5 font-mono text-[11px] text-fg-2">
                  <RefreshCw className="h-3 w-3 shrink-0 animate-spin text-primary" />
                  <span className="truncate">{installProgressLine}</span>
                </div>
              ) : null}

              {nodeBlocked ? (
                <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">
                  {t("oioiAccount.envCheckNodeBlocked", {
                    required: nodeBlocked.required,
                    current: nodeBlocked.current,
                  })}
                </p>
              ) : null}

              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {!codexCliOk ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={installingCodex}
                    onClick={() => void handleInstallOrUpdateCodex("install")}
                  >
                    {installingCodex ? (
                      <RefreshCw className="me-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Wrench className="me-1.5 h-3.5 w-3.5" />
                    )}
                    {installingCodex
                      ? t("oioiAccount.envCheckInstallingCodex")
                      : t("oioiAccount.envCheckInstallCodex")}
                  </Button>
                ) : codexHasUpdate && !nodeBlocked ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={installingCodex}
                    onClick={() => void handleInstallOrUpdateCodex("update")}
                  >
                    <RefreshCw
                      className={`me-1.5 h-3.5 w-3.5 ${installingCodex ? "animate-spin" : ""}`}
                    />
                    {installingCodex
                      ? t("oioiAccount.envCheckUpdatingCodex")
                      : t("oioiAccount.envCheckUpdateCodex")}
                  </Button>
                ) : null}

                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    void handleCopyCommand(
                      "npm install -g @openai/codex --registry=https://registry.npmmirror.com",
                      "npm",
                    )
                  }
                >
                  <Copy className="me-1.5 h-3.5 w-3.5" />
                  {t("oioiAccount.envCheckCopyMirrorInstall")}
                </Button>
              </div>
            </div>
          )}

          {/* 3. ~/.codex Managed Config */}
          <div className="rounded-2xl border border-black/[0.06] bg-[#f9f9f8] p-3.5 dark:border-white/[0.08] dark:bg-[#1c1c1c]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {configOk ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                ) : (
                  <AlertCircle className="h-4 w-4 text-amber-500" />
                )}
                <span className="text-sm font-semibold text-fg-1">
                  {t("oioiAccount.envCheckConfigTitle")}
                </span>
              </div>
              {configOk ? (
                <Badge
                  variant="outline"
                  className="border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                >
                  {envData?.codexConfig.isOioiManagedActive
                    ? t("oioiAccount.envCheckConfigActive")
                    : t("oioiAccount.envCheckConfigValid")}
                </Badge>
              ) : (
                <Badge variant="outline">
                  {t("oioiAccount.envCheckConfigPending")}
                </Badge>
              )}
            </div>

            {envData ? (
              <div className="mt-2 grid grid-cols-1 gap-1 text-[11px] text-fg-2 sm:grid-cols-2">
                <div className="truncate">
                  {t("oioiAccount.envCheckGatewayLabel", {
                    value:
                      envData.codexConfig.baseUrl ||
                      t("oioiAccount.envCheckNotWritten"),
                  })}
                </div>
                <div className="truncate">
                  {t("oioiAccount.envCheckModelLabel", {
                    value:
                      envData.codexConfig.model ||
                      t("oioiAccount.envCheckNotSpecified"),
                  })}
                </div>
                <div className="truncate font-mono">
                  {t("oioiAccount.envCheckKeyLabel", {
                    value: envData.codexConfig.hasApiKey
                      ? envData.codexConfig.maskedApiKey
                      : t("oioiAccount.envCheckAuthMissing"),
                  })}
                </div>
                <div className="truncate font-mono">
                  {t("oioiAccount.envCheckTomlLabel", {
                    value: envData.codexConfig.configTomlValid
                      ? t("oioiAccount.envCheckTomlValid")
                      : t("oioiAccount.envCheckTomlInvalid"),
                  })}
                </div>
              </div>
            ) : null}

            {envData?.codexConfig.error ? (
              <p className="mt-1.5 text-xs text-destructive">
                {envData.codexConfig.error}
              </p>
            ) : null}

            {!configOk ? (
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {authenticated && onResyncConfig ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={syncingCfg}
                    onClick={() => void handleResync()}
                  >
                    <RefreshCw
                      className={`me-1.5 h-3.5 w-3.5 ${syncingCfg ? "animate-spin" : ""}`}
                    />
                    {t("oioiAccount.envCheckSyncConfigBtn")}
                  </Button>
                ) : (
                  <span className="text-xs text-fg-2">
                    {t("oioiAccount.envCheckSignInHint")}
                  </span>
                )}
              </div>
            ) : null}
          </div>

          {/* 4. Connectivity Self-Check */}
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
                    {connResult.oioiService.detail}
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
                    {connResult.newapiGateway.detail}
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
                      {t("oioiAccount.subscribePlan")}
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
              ? desktopSupported
                ? t("oioiAccount.envCheckFooterReadyDesktop")
                : t("oioiAccount.envCheckFooterReady")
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
          {desktopSupported ? (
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
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={!configOk || launchingTerminal}
              onClick={() => void handleLaunchTerminal()}
            >
              <Terminal className="me-1.5 h-3.5 w-3.5" />
              {launchingTerminal
                ? t("oioiAccount.envCheckOpeningTerminal")
                : t("oioiAccount.envCheckOpenTerminal")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
