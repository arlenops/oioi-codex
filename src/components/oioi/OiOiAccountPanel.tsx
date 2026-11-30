import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  KeyRound,
  LogIn,
  LogOut,
  RefreshCw,
  RotateCcw,
  ShoppingBag,
  Sparkles,
  Terminal,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { providersApi } from "@/lib/api";
import { toast } from "@/lib/toast";
import {
  OIOI_ORIGIN_PRESETS,
  oioiAccountApi,
  type OiOiBalanceSummary,
  type OiOiBootstrapView,
  type OiOiSessionView,
} from "@/lib/api/oioiAccount";
import { OiOiEnvCheckDialog } from "@/components/oioi/OiOiEnvCheckDialog";
import { OiOiTopUpDialog } from "@/components/oioi/OiOiTopUpDialog";

interface OiOiAccountPanelProps {
  onProvidersMutated?: () => void;
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) return err.message;
  if (typeof err === "string" && err.trim()) return err;
  return fallback;
}

function formatUsd(value: number | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "$0.00";
  if (value === 0) return "$0.00";
  return value >= 1 ? `$${value.toFixed(2)}` : `$${value.toFixed(4)}`;
}

export function OiOiAccountPanel({
  onProvidersMutated,
}: OiOiAccountPanelProps) {
  const [initializing, setInitializing] = useState(true);
  const [session, setSession] = useState<OiOiSessionView | null>(null);
  const [bootstrap, setBootstrap] = useState<OiOiBootstrapView | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [originInput, setOriginInput] = useState<string>(
    OIOI_ORIGIN_PRESETS[0].value,
  );
  const [showOriginPicker, setShowOriginPicker] = useState(false);

  const [loggingIn, setLoggingIn] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [refreshingStatus, setRefreshingStatus] = useState(false);
  const [switchingGroup, setSwitchingGroup] = useState(false);
  const [settingModel, setSettingModel] = useState(false);
  const [rotatingKey, setRotatingKey] = useState(false);
  const [rotateConfirmOpen, setRotateConfirmOpen] = useState(false);
  const [topUpOpen, setTopUpOpen] = useState(false);
  const [envCheckOpen, setEnvCheckOpen] = useState(false);
  const [openingTerminal, setOpeningTerminal] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const loadBootstrap = useCallback(
    async (silent = false) => {
      setSyncing(true);
      setSyncError(null);
      try {
        const data = await oioiAccountApi.bootstrap();
        setBootstrap(data);
        setSession({
          authenticated: true,
          origin: data.origin,
          user: data.user,
        });
        onProvidersMutated?.();
        if (!silent) {
          toast.success("已同步 OiOi 托管配置到 Codex");
        }
      } catch (err) {
        const msg = errorMessage(err, "同步 OiOi 托管配置失败");
        setSyncError(msg);
        if (!silent) {
          toast.error(msg);
        }
        const latestSession = await oioiAccountApi
          .getSession()
          .catch(() => null);
        if (latestSession && !latestSession.authenticated) {
          setSession(latestSession);
          setBootstrap(null);
        }
      } finally {
        setSyncing(false);
      }
    },
    [onProvidersMutated],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const sess = await oioiAccountApi.getSession();
        if (cancelled) return;
        setSession(sess);
        if (sess.origin) {
          setOriginInput(sess.origin);
        }
        if (sess.authenticated) {
          await loadBootstrap(true);
        }
      } catch (err) {
        if (!cancelled) {
          setSyncError(errorMessage(err, "读取登录状态失败"));
        }
      } finally {
        if (!cancelled) {
          setInitializing(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadBootstrap]);

  const handleLogin = async () => {
    setLoggingIn(true);
    setSyncError(null);
    try {
      const data = await oioiAccountApi.login(originInput);
      setBootstrap(data);
      setSession({
        authenticated: true,
        origin: data.origin,
        user: data.user,
      });
      onProvidersMutated?.();
      toast.success("登录成功，已自动配置 Codex 与 ~/.codex/");
    } catch (err) {
      const msg = errorMessage(err, "登录 OiOi 账号失败");
      setSyncError(msg);
      toast.error(msg);
    } finally {
      setLoggingIn(false);
    }
  };

  const handleRefreshStatus = async () => {
    setRefreshingStatus(true);
    setSyncError(null);
    try {
      const next = await oioiAccountApi.status();
      setBootstrap((prev) =>
        prev
          ? {
              ...prev,
              account: next.account,
              balance: next.balance,
              groups: next.groups,
            }
          : prev,
      );
      toast.success("已刷新 OiOi 账户余额");
    } catch (err) {
      const msg = errorMessage(err, "刷新账户额度失败");
      setSyncError(msg);
      toast.error(msg);
    } finally {
      setRefreshingStatus(false);
    }
  };

  const handleSwitchGroup = async (groupId: string) => {
    if (!bootstrap || groupId === bootstrap.account.currentGroup) return;
    setSwitchingGroup(true);
    setSyncError(null);
    try {
      const res = await oioiAccountApi.switchGroup(groupId);
      setBootstrap((prev) =>
        prev
          ? {
              ...prev,
              account: { ...prev.account, currentGroup: res.currentGroup },
              groups: res.groups,
              defaultModel: res.defaultModel,
              models: res.models,
            }
          : prev,
      );
      toast.success(`已切换到分组「${groupId}」，即时生效`);
    } catch (err) {
      toast.error(errorMessage(err, "切换分组失败"));
    } finally {
      setSwitchingGroup(false);
    }
  };

  const handleSetModel = async (model: string) => {
    if (!bootstrap || model === bootstrap.currentModel) return;
    setSettingModel(true);
    try {
      const saved = await oioiAccountApi.setModel(model);
      setBootstrap((prev) => (prev ? { ...prev, currentModel: saved } : prev));
      onProvidersMutated?.();
      toast.success(`默认模型已切换为 ${saved}`);
    } catch (err) {
      toast.error(errorMessage(err, "切换默认模型失败"));
    } finally {
      setSettingModel(false);
    }
  };

  const handleRotateKey = async () => {
    setRotatingKey(true);
    try {
      const res = await oioiAccountApi.rotateKey();
      setRotateConfirmOpen(false);
      setBootstrap((prev) =>
        prev
          ? {
              ...prev,
              maskedApiKey: res.maskedApiKey,
              account: {
                ...prev.account,
                activeTokenId: res.tokenId,
                currentGroup: res.group,
              },
            }
          : prev,
      );
      onProvidersMutated?.();
      toast.success("已重置 API 密钥并自动更新本机 ~/.codex/auth.json");
    } catch (err) {
      toast.error(errorMessage(err, "重置 API 密钥失败"));
    } finally {
      setRotatingKey(false);
    }
  };

  const handleTopUpBalanceUpdated = useCallback(
    (nextBalance?: OiOiBalanceSummary | null) => {
      if (nextBalance) {
        setBootstrap((prev) =>
          prev ? { ...prev, balance: nextBalance } : prev,
        );
        return;
      }
      void oioiAccountApi
        .status()
        .then((next) => {
          setBootstrap((prev) =>
            prev
              ? {
                  ...prev,
                  account: next.account,
                  balance: next.balance,
                  groups: next.groups,
                }
              : prev,
          );
        })
        .catch(() => undefined);
    },
    [],
  );

  const handleOpenTerminal = async () => {
    setOpeningTerminal(true);
    try {
      await providersApi.openTerminal("oioi-managed", "codex");
      toast.success("已打开 Codex 终端");
    } catch (err) {
      toast.error(errorMessage(err, "打开 Codex 终端失败"));
    } finally {
      setOpeningTerminal(false);
    }
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await oioiAccountApi.logout();
      setSession({ authenticated: false, origin: originInput, user: null });
      setBootstrap(null);
      setSyncError(null);
      toast.success("已退出 OiOi 生态账号");
    } catch (err) {
      toast.error(errorMessage(err, "退出登录失败"));
    } finally {
      setLoggingOut(false);
    }
  };

  if (initializing) {
    return (
      <section className="rounded-xl border border-border bg-surface p-4 shadow-sm">
        <div className="flex items-center gap-2 text-sm text-fg-2">
          <RefreshCw className="h-4 w-4 animate-spin" />
          <span>正在检查 OiOi 生态登录状态...</span>
        </div>
      </section>
    );
  }

  if (!session?.authenticated) {
    return (
      <section className="rounded-xl border border-border bg-surface p-4 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              <h2 className="text-base font-semibold text-fg-1">
                OiOi 生态一键配置
              </h2>
              <Badge variant="outline" className="text-[11px] font-normal">
                小白免手动配 Key
              </Badge>
            </div>
            <p className="text-xs leading-relaxed text-fg-2">
              使用 OiOi 账号登录后，系统将自动创建隔离托管子账号并写入{" "}
              <code className="rounded bg-subtle px-1 py-0.5 text-[11px]">
                ~/.codex/config.toml
              </code>{" "}
              与{" "}
              <code className="rounded bg-subtle px-1 py-0.5 text-[11px]">
                auth.json
              </code>
              ，打开终端即可直接运行 Codex。
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setEnvCheckOpen(true)}
            >
              <Activity className="me-1 h-3.5 w-3.5" />
              <span>环境体检</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setShowOriginPicker((v) => !v)}
              disabled={loggingIn}
            >
              <span>环境</span>
              {showOriginPicker ? (
                <ChevronUp className="ms-1 h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="ms-1 h-3.5 w-3.5" />
              )}
            </Button>
            <Button
              type="button"
              onClick={() => void handleLogin()}
              disabled={loggingIn}
            >
              {loggingIn ? (
                <>
                  <RefreshCw className="me-1.5 h-4 w-4 animate-spin" />
                  <span>等待浏览器授权...</span>
                </>
              ) : (
                <>
                  <LogIn className="me-1.5 h-4 w-4" />
                  <span>登录 OiOi 账号</span>
                </>
              )}
            </Button>
          </div>
        </div>

        {showOriginPicker ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <span className="text-xs text-fg-2">身份站点：</span>
            {OIOI_ORIGIN_PRESETS.map((preset) => (
              <Button
                key={preset.value}
                type="button"
                size="sm"
                variant={originInput === preset.value ? "default" : "outline"}
                onClick={() => setOriginInput(preset.value)}
                disabled={loggingIn}
              >
                {preset.label}
              </Button>
            ))}
            <Input
              value={originInput}
              onChange={(e) => setOriginInput(e.target.value)}
              placeholder="https://oioiart.com"
              className="h-8 w-56 text-xs"
              disabled={loggingIn}
            />
          </div>
        ) : null}

        {syncError ? (
          <div className="mt-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {syncError}
          </div>
        ) : null}

        <OiOiEnvCheckDialog
          open={envCheckOpen}
          onOpenChange={setEnvCheckOpen}
          authenticated={false}
        />
      </section>
    );
  }

  const displayName =
    bootstrap?.user.displayName ||
    bootstrap?.user.username ||
    session.user?.displayName ||
    session.user?.username ||
    "OiOi 用户";
  const initialChar = displayName.slice(0, 1).toUpperCase();
  const groupList = bootstrap?.groups ?? [];
  const modelList = bootstrap?.models ?? [];

  return (
    <section className="rounded-xl border border-border bg-surface p-4 shadow-sm">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-semibold text-primary">
            {initialChar}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate text-sm font-semibold text-fg-1">
                {displayName}
              </span>
              <Badge
                variant="outline"
                className="gap-1 text-[11px] font-normal"
              >
                <CheckCircle2 className="h-3 w-3 text-emerald-500" />
                <span>~/.codex 已就绪</span>
              </Badge>
              {bootstrap?.maskedApiKey ? (
                <Badge variant="secondary" className="font-mono text-[11px]">
                  {bootstrap.maskedApiKey}
                </Badge>
              ) : null}
            </div>
            <p className="truncate text-xs text-fg-2">
              {bootstrap?.account.newapiUsername
                ? `托管账号 ${bootstrap.account.newapiUsername} · `
                : ""}
              {(bootstrap?.origin || session.origin).replace(
                /^https?:\/\//,
                "",
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleOpenTerminal()}
            disabled={openingTerminal || syncing || !bootstrap}
          >
            <Terminal className="me-1 h-3.5 w-3.5" />
            <span>{openingTerminal ? "打开中..." : "打开终端"}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setEnvCheckOpen(true)}
          >
            <Activity className="me-1 h-3.5 w-3.5" />
            <span>环境体检</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleRefreshStatus()}
            disabled={refreshingStatus || syncing || !bootstrap}
          >
            <RefreshCw
              className={`me-1 h-3.5 w-3.5 ${refreshingStatus ? "animate-spin" : ""}`}
            />
            <span>刷新余额</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadBootstrap(false)}
            disabled={syncing}
          >
            <RotateCcw
              className={`me-1 h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`}
            />
            <span>重新同步</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setRotateConfirmOpen(true)}
            disabled={rotatingKey || syncing || !bootstrap}
          >
            <KeyRound className="me-1 h-3.5 w-3.5" />
            <span>重置密钥</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void handleLogout()}
            disabled={loggingOut}
          >
            <LogOut className="me-1 h-3.5 w-3.5" />
            <span>退出</span>
          </Button>
        </div>
      </div>

      {syncError ? (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <span>{syncError}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void loadBootstrap(false)}
            disabled={syncing}
          >
            重试同步
          </Button>
        </div>
      ) : null}

      {bootstrap ? (
        <div className="mt-3 grid grid-cols-1 gap-3 border-t border-border pt-3 md:grid-cols-3">
          <div className="flex flex-col justify-between rounded-lg border border-border bg-subtle/40 px-3 py-2.5">
            <div className="flex items-center justify-between text-xs text-fg-2">
              <span className="flex items-center gap-1">
                <Wallet className="h-3.5 w-3.5" />
                可用额度 (USD)
              </span>
              <span>已用 {formatUsd(bootstrap.balance.usedUsd)}</span>
            </div>
            <div className="mt-1 flex items-center justify-between gap-2">
              <div className="text-lg font-semibold tabular-nums text-fg-1">
                {formatUsd(bootstrap.balance.remainingUsd)}
              </div>
              <Button
                type="button"
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={() => setTopUpOpen(true)}
              >
                <ShoppingBag className="me-1 h-3.5 w-3.5" />
                购买额度
              </Button>
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-lg border border-border bg-subtle/40 px-3 py-2.5">
            <span className="mb-1.5 text-xs text-fg-2">
              线路分组（即时切换）
            </span>
            <Select
              value={bootstrap.account.currentGroup}
              onValueChange={(value) => void handleSwitchGroup(value)}
              disabled={switchingGroup || groupList.length === 0}
            >
              <SelectTrigger className="h-8 bg-surface text-xs">
                <SelectValue placeholder="选择线路分组" />
              </SelectTrigger>
              <SelectContent>
                {groupList.map((group) => (
                  <SelectItem key={group.id} value={group.id}>
                    {group.label}
                    {group.ratio ? ` · ${group.ratio}x` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col justify-between rounded-lg border border-border bg-subtle/40 px-3 py-2.5">
            <span className="mb-1.5 text-xs text-fg-2">默认 Codex 模型</span>
            <Select
              value={bootstrap.currentModel}
              onValueChange={(value) => void handleSetModel(value)}
              disabled={settingModel || modelList.length === 0}
            >
              <SelectTrigger className="h-8 bg-surface text-xs">
                <SelectValue placeholder="选择默认模型" />
              </SelectTrigger>
              <SelectContent>
                {modelList.map((model) => (
                  <SelectItem key={model} value={model}>
                    {model}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      ) : (
        <div className="mt-3 text-xs text-fg-2">
          {syncing
            ? "正在开通托管账号并同步 ~/.codex 配置..."
            : "尚未完成托管配置同步，请点击右上角「重新同步」。"}
        </div>
      )}

      <ConfirmDialog
        isOpen={rotateConfirmOpen}
        title="重置 OiOi Codex 密钥？"
        message="重置后会立即签发新密钥并更新本机 ~/.codex/auth.json，原有旧密钥会同步停用。"
        confirmText="确认重置"
        pending={rotatingKey}
        onConfirm={() => void handleRotateKey()}
        onCancel={() => setRotateConfirmOpen(false)}
      />

      <OiOiTopUpDialog
        open={topUpOpen}
        onOpenChange={setTopUpOpen}
        currentBalanceUsd={bootstrap?.balance.remainingUsd}
        onBalanceUpdated={handleTopUpBalanceUpdated}
      />

      <OiOiEnvCheckDialog
        open={envCheckOpen}
        onOpenChange={setEnvCheckOpen}
        authenticated={true}
        onResyncConfig={() => loadBootstrap(false)}
        onOpenTopUp={() => setTopUpOpen(true)}
      />
    </section>
  );
}
