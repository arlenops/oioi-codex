import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Copy,
  Download,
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
  oioiAccountApi,
  type OiOiConnectivityCheckView,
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
  if (err instanceof Error && err.message.trim()) return err.message;
  if (typeof err === "string" && err.trim()) return err;
  return fallback;
}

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

  const runEnvCheck = useCallback(async () => {
    setChecking(true);
    setEnvError(null);
    try {
      const [envRes, toolRes] = await Promise.all([
        oioiAccountApi.checkEnvironment(),
        settingsApi.getToolVersions(["codex"]).catch(() => [] as ToolVersion[]),
      ]);
      setEnvData(envRes);
      setCodexTool(toolRes[0] ?? null);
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
    return () => {
      active = false;
      void unlistenPromise.then((unlisten) => unlisten());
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
      toast.success("已打开 Codex 终端");
    } catch (err) {
      toast.error(errMsg(err, "打开终端失败，请确认本机终端权限"));
    } finally {
      setLaunchingTerminal(false);
    }
  };

  const codexVersion = codexTool?.version ?? envData?.codexCliVersion ?? null;
  const codexBroken = Boolean(codexTool?.installed_but_broken);
  const codexHasUpdate =
    !codexBroken &&
    Boolean(codexVersion) &&
    isUpdateAvailable(codexVersion, codexTool?.latest_version ?? null);
  const nodeBlocked = codexTool?.update_blocked_by_node ?? null;

  const configOk = Boolean(
    envData?.codexConfig.configTomlValid &&
      envData?.codexConfig.authJsonExists &&
      envData?.codexConfig.hasApiKey,
  );
  const codexCliOk = Boolean(codexVersion) && !codexBroken;
  const allBasicsReady = Boolean(
    envData?.node.meetsMinimum && codexCliOk && configOk,
  );
  const hint = nodeInstallHint(envData?.platform || "macos");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <div className="flex items-center justify-between gap-3">
            <div>
              <DialogTitle className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-primary" />
                <span>OiOi-Codex 一键环境体检</span>
              </DialogTitle>
              <DialogDescription className="mt-1">
                自动检查 Node.js、Codex CLI、~/.codex 托管配置与 New API
                模型网关连通性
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
              重新体检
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

          {/* 1. Node.js & npm */}
          <div className="rounded-2xl border border-black/[0.06] bg-[#f9f9f8] p-3.5 dark:border-white/[0.08] dark:bg-[#1c1c1c]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {envData?.node.meetsMinimum ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                ) : (
                  <AlertCircle className="h-4 w-4 text-amber-500" />
                )}
                <span className="text-sm font-semibold text-fg-1">
                  1. Node.js & npm 运行环境
                </span>
              </div>
              {checking && !envData ? (
                <Badge variant="outline">检测中...</Badge>
              ) : envData?.node.meetsMinimum ? (
                <Badge
                  variant="outline"
                  className="border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                >
                  Node v{envData.node.version}
                  {envData.npm.version ? ` · npm ${envData.npm.version}` : ""}
                </Badge>
              ) : envData?.node.installed ? (
                <Badge variant="destructive">
                  版本过低 (v{envData.node.version || "?"}，建议 ≥ 18)
                </Badge>
              ) : (
                <Badge variant="destructive">未检测到 Node.js</Badge>
              )}
            </div>

            {envData?.node.path ? (
              <p className="mt-1.5 truncate font-mono text-[11px] text-fg-2">
                路径：{envData.node.path}
              </p>
            ) : null}

            {envData && !envData.node.meetsMinimum ? (
              <div className="mt-2.5 space-y-2">
                <p className="text-xs text-fg-2">
                  运行 npm 版 Codex CLI 需要 Node.js 18+（推荐 LTS
                  20/22）。也可点下方「一键安装 Codex CLI」使用官方独立安装包。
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
                    下载 Node.js LTS
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      void handleCopyCommand(
                        hint.command,
                        `${hint.label} 安装命令`,
                      )
                    }
                  >
                    <Copy className="me-1.5 h-3.5 w-3.5" />
                    复制命令 ({hint.label})
                  </Button>
                </div>
              </div>
            ) : null}
          </div>

          {/* 2. Codex CLI */}
          <div className="rounded-2xl border border-black/[0.06] bg-[#f9f9f8] p-3.5 dark:border-white/[0.08] dark:bg-[#1c1c1c]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {codexCliOk ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                ) : (
                  <AlertCircle className="h-4 w-4 text-amber-500" />
                )}
                <span className="text-sm font-semibold text-fg-1">
                  2. Codex CLI（@openai/codex）
                </span>
              </div>
              {checking && !envData ? (
                <Badge variant="outline">检测中...</Badge>
              ) : codexBroken ? (
                <Badge variant="destructive">已安装但无法正常运行</Badge>
              ) : codexVersion ? (
                <Badge
                  variant="outline"
                  className="border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                >
                  v{codexVersion}
                  {codexHasUpdate && codexTool?.latest_version
                    ? ` → 最新 v${codexTool.latest_version}`
                    : "（已是可用版本）"}
                </Badge>
              ) : (
                <Badge variant="destructive">未安装</Badge>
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
                新版 Codex 需要 Node {nodeBlocked.required}（当前{" "}
                {nodeBlocked.current}），请先升级 Node 后再更新。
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
                    ? "正在安装 Codex CLI..."
                    : "一键安装 Codex CLI"}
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
                  {installingCodex ? "正在升级..." : "一键升级至最新版"}
                </Button>
              ) : null}

              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() =>
                  void handleCopyCommand(
                    "npm install -g @openai/codex --registry=https://registry.npmmirror.com",
                    "国内镜像安装命令",
                  )
                }
              >
                <Copy className="me-1.5 h-3.5 w-3.5" />
                复制国内镜像安装命令
              </Button>
            </div>
          </div>

          {/* 3. 本机 ~/.codex 托管配置 */}
          <div className="rounded-2xl border border-black/[0.06] bg-[#f9f9f8] p-3.5 dark:border-white/[0.08] dark:bg-[#1c1c1c]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {configOk ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                ) : (
                  <AlertCircle className="h-4 w-4 text-amber-500" />
                )}
                <span className="text-sm font-semibold text-fg-1">
                  3. 本机 ~/.codex 托管配置
                </span>
              </div>
              {configOk ? (
                <Badge
                  variant="outline"
                  className="border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                >
                  {envData?.codexConfig.isOioiManagedActive
                    ? "OiOi 托管已激活"
                    : "文件有效"}
                </Badge>
              ) : (
                <Badge variant="outline">待同步</Badge>
              )}
            </div>

            {envData ? (
              <div className="mt-2 grid grid-cols-1 gap-1 text-[11px] text-fg-2 sm:grid-cols-2">
                <div className="truncate">
                  网关：{envData.codexConfig.baseUrl || "尚未写入"}
                </div>
                <div className="truncate">
                  模型：{envData.codexConfig.model || "未指定"}
                </div>
                <div className="truncate font-mono">
                  密钥：
                  {envData.codexConfig.hasApiKey
                    ? envData.codexConfig.maskedApiKey
                    : "未写入 auth.json"}
                </div>
                <div className="truncate font-mono">
                  config.toml：
                  {envData.codexConfig.configTomlValid
                    ? "语法正常"
                    : "缺失或格式异常"}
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
                    一键同步托管配置
                  </Button>
                ) : (
                  <span className="text-xs text-fg-2">
                    请先点击主界面右上角「登录 OiOi 账号」，系统将自动写入
                    ~/.codex。
                  </span>
                )}
              </div>
            ) : null}
          </div>

          {/* 4. 连通性自检 */}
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
                  4. 服务端与模型网关连通性自检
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
                {testingConn ? "测试中..." : "立即测试连通性"}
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
                      OiOi 生态服务端
                    </span>
                    <span className="font-mono text-[11px] text-fg-2">
                      {connResult.oioiService.ok ? "通过" : "异常"} ·{" "}
                      {connResult.oioiService.latencyMs}ms
                    </span>
                  </div>
                  <p className="mt-0.5 text-fg-2">
                    {connResult.oioiService.detail}
                  </p>
                </div>

                <div className="rounded-lg border border-border bg-surface px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-fg-1">
                      New API 模型网关 (/models)
                    </span>
                    <span className="font-mono text-[11px] text-fg-2">
                      {connResult.newapiGateway.ok ? "通过" : "异常"} ·{" "}
                      {connResult.newapiGateway.latencyMs}ms
                    </span>
                  </div>
                  <p className="mt-0.5 text-fg-2">
                    {connResult.newapiGateway.detail}
                  </p>
                </div>

                {connResult.remainingUsd !== undefined &&
                connResult.remainingUsd !== null &&
                connResult.remainingUsd <= 0 &&
                onOpenTopUp ? (
                  <div className="flex items-center justify-between rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-amber-700 dark:text-amber-300">
                    <span>
                      当前可用余额为 $0.00，购买额度包即可开始使用 Codex CLI。
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        onOpenChange(false);
                        onOpenTopUp();
                      }}
                    >
                      去购买额度
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : (
              <p className="mt-2 text-xs text-fg-2">
                该自检仅调用健康接口与 `/v1/models`
                模型列表，不消耗任何美元额度。
              </p>
            )}
          </div>
        </div>

        <DialogFooter className="border-t border-border">
          <span className="me-auto text-[11px] text-fg-2">
            {allBasicsReady
              ? "环境已全部就绪，可以直接启动 Codex CLI"
              : "按上方提示完成绿色校验后即可直接使用"}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            关闭
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!configOk || launchingTerminal}
            onClick={() => void handleLaunchTerminal()}
          >
            <Terminal className="me-1.5 h-3.5 w-3.5" />
            {launchingTerminal ? "正在打开..." : "在终端中打开 Codex"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
