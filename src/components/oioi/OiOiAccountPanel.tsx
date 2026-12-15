import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Activity,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Crown,
  ExternalLink,
  HelpCircle,
  Lock,
  LogIn,
  LogOut,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Terminal,
} from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { HoverTip } from "@/components/ui/hover-tip";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { settingsApi } from "@/lib/api";
import { mcpApi } from "@/lib/api/mcp";
import { skillsApi, type BuiltinSkillInfo } from "@/lib/api/skills";
import { copyText } from "@/lib/clipboard";
import { toast } from "@/lib/toast";
import {
  DESKTOP_APP_NOT_INSTALLED_PREFIX,
  DESKTOP_ZH_UNLOCK_REQUIRED_PREFIX,
  OIOI_ORIGIN_PRESETS,
  oioiAccountApi,
  type OiOiAccountSummary,
  type OiOiActiveSubscriptionItem,
  type OiOiBalanceSummary,
  type OiOiBootstrapView,
  type OiOiCodexPlan,
  type OiOiDesktopZhEntitlement,
  type OiOiPortalTicketCategory,
  type OiOiSessionView,
  type OiOiSubscriptionSummary,
} from "@/lib/api/oioiAccount";
import {
  OiOiDesktopZhUnlockDialog,
  formatCompactYuan,
} from "@/components/oioi/OiOiDesktopZhUnlockDialog";
import { OiOiEnvCheckDialog } from "@/components/oioi/OiOiEnvCheckDialog";
import { OiOiModelConfigDialog } from "@/components/oioi/OiOiModelConfigDialog";
import { OiOiRedeemDialog } from "@/components/oioi/OiOiRedeemDialog";
import { OiOiTopUpDialog } from "@/components/oioi/OiOiTopUpDialog";
import { handleDesktopLaunchOutcome } from "@/components/oioi/desktopLaunchFeedback";
import { IS_AGENT_EDITION } from "@/config/edition";
import type { CodexCatalogModel } from "@/types";
import type { AppMode } from "@/types/proxy";
import {
  formatRemainingDays,
  formatShortQuotaUsd,
  formatUnixDate,
  formatWeeklyResetCountdown,
  resolveSubscriptionQuota,
  resolveUiLang,
  sortActiveSubscriptions,
} from "@/components/oioi/subscriptionFormat";
import { cn } from "@/lib/utils";

interface OiOiAccountPanelProps {
  managedCurrentModel?: string;
  managedCatalogModels?: string[];
  managedCatalogEntries?: CodexCatalogModel[];
  managedBaseUrl?: string;
  codexAppMode?: AppMode;
  onProvidersMutated?: () => void;
  onSkillsMutated?: () => void;
  onAuthStateChange?: (authenticated: boolean) => void;
  onUnreadPortalCountChange?: (count: number) => void;
  onOpenTickets?: (category?: OiOiPortalTicketCategory) => void;
  loginRequestNonce?: number;
  modeTabsSlotRef?: (node: HTMLDivElement | null) => void;
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) return err.message;
  if (typeof err === "string" && err.trim()) return err;
  return fallback;
}

function formatQuotaPercent(pct: number): string {
  if (!Number.isFinite(pct) || pct <= 0) return "0%";
  const rounded = Math.min(100, Math.round(pct * 10) / 10);
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`;
}

const OIOI_HOME_URL = "https://oioibot.com";
const BUILTIN_IMAGE_SKILL_ID = "builtin:chatgpt-image";
const BUILTIN_IMAGE_MCP_ID = "oioi_image";

async function fetchBuiltinImageSkill(): Promise<BuiltinSkillInfo | null> {
  if (typeof skillsApi?.getBuiltin !== "function") {
    return null;
  }
  const items = await skillsApi.getBuiltin();
  return items.find((item) => item.id === BUILTIN_IMAGE_SKILL_ID) ?? null;
}

export const QUOTA_AUTO_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
export const COUNTDOWN_TICK_INTERVAL_MS = 60 * 1000;

function buildPlansMap(items?: OiOiCodexPlan[]): Record<number, OiOiCodexPlan> {
  const map: Record<number, OiOiCodexPlan> = {};
  for (const plan of items ?? []) {
    if (plan.newapiPlanId > 0 && !map[plan.newapiPlanId]) {
      map[plan.newapiPlanId] = plan;
    }
  }
  return map;
}

function mergeAccountSummary(
  prev: OiOiAccountSummary,
  next: OiOiAccountSummary,
): OiOiAccountSummary {
  return {
    ...prev,
    ...next,
    id: next.id > 0 ? next.id : prev.id,
    oioiUserId: next.oioiUserId > 0 ? next.oioiUserId : prev.oioiUserId,
    newapiUserId: next.newapiUserId > 0 ? next.newapiUserId : prev.newapiUserId,
    newapiUsername: next.newapiUsername || prev.newapiUsername,
    currentGroup: next.currentGroup || prev.currentGroup,
    activeTokenId:
      next.activeTokenId > 0 ? next.activeTokenId : prev.activeTokenId,
    status: next.status || prev.status,
  };
}

const PANEL_SHELL_CLASS =
  "overflow-hidden rounded-[22px] border border-zinc-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_32px_-12px_rgba(15,23,42,0.06)] dark:border-white/[0.1] dark:bg-[#161616] dark:shadow-none";

const BENTO_CARD_CLASS =
  "rounded-[16px] border border-zinc-200/75 bg-[#FAFAFB] p-5 dark:border-white/[0.08] dark:bg-[#1c1c1c]";

const ACTION_PILL_CLASS =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-zinc-200/90 bg-zinc-50/80 px-3.5 text-[13px] font-medium text-zinc-700 transition-all duration-150 hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-950 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 dark:border-white/[0.12] dark:bg-white/[0.06] dark:text-zinc-200 dark:hover:bg-white/[0.1]";

const PRIMARY_PILL_CLASS =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-zinc-950 px-4 text-[13px] font-medium text-white shadow-sm transition-all duration-150 hover:bg-zinc-800 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200";

export function OiOiAccountPanel({
  managedCurrentModel,
  managedCatalogModels,
  managedCatalogEntries,
  managedBaseUrl,
  codexAppMode = "direct",
  onProvidersMutated,
  onSkillsMutated,
  onAuthStateChange,
  onUnreadPortalCountChange,
  onOpenTickets,
  loginRequestNonce = 0,
  modeTabsSlotRef,
}: OiOiAccountPanelProps) {
  const { t, i18n } = useTranslation();
  const uiLang = resolveUiLang(i18n.language);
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
  const [modelConfigOpen, setModelConfigOpen] = useState(false);
  const [topUpOpen, setTopUpOpen] = useState(false);
  const [envCheckOpen, setEnvCheckOpen] = useState(false);
  const [launchingApp, setLaunchingApp] = useState(false);
  const [zhLaunchEnabled, setZhLaunchEnabled] = useState(false);
  const [savingZhLaunch, setSavingZhLaunch] = useState(false);
  const [desktopZhUnlockOpen, setDesktopZhUnlockOpen] = useState(false);
  const [imageSkillInfo, setImageSkillInfo] = useState<BuiltinSkillInfo | null>(
    null,
  );
  const [imageSkillEnabled, setImageSkillEnabled] = useState(false);
  const [savingImageSkill, setSavingImageSkill] = useState(false);
  const [restartConfirmApp, setRestartConfirmApp] = useState<string | null>(
    null,
  );
  const [loggingOut, setLoggingOut] = useState(false);
  const [copiedUserId, setCopiedUserId] = useState(false);
  const [nowUnixSeconds, setNowUnixSeconds] = useState(() =>
    Math.floor(Date.now() / 1000),
  );
  const [plansByNewapiId, setPlansByNewapiId] = useState<
    Record<number, OiOiCodexPlan>
  >({});
  const [selectedSubId, setSelectedSubId] = useState<number | null>(null);

  const copyTimerRef = useRef<number | null>(null);
  const syncingRef = useRef(false);
  const refreshingStatusRef = useRef(false);
  const hasBootstrapRef = useRef(false);
  const lastStatusRefreshAtRef = useRef(0);
  const plansFetchingRef = useRef(false);
  const plansLoadedRef = useRef(false);

  syncingRef.current = syncing;
  hasBootstrapRef.current = Boolean(bootstrap);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const effectiveCurrentModel =
    managedCurrentModel?.trim() || bootstrap?.currentModel || "";
  const configuredCatalogCount =
    managedCatalogEntries?.length ?? managedCatalogModels?.length ?? 0;
  const desktopZhEntitlement = bootstrap?.desktopZhEntitlement ?? null;
  const isDesktopZhLocked = Boolean(
    desktopZhEntitlement?.paywallEnabled && !desktopZhEntitlement.unlocked,
  );
  const compactZhUnlockPrice = formatCompactYuan(
    desktopZhEntitlement?.price,
    desktopZhEntitlement?.priceFen,
  );

  const syncImageSkillInfo = useCallback((target: BuiltinSkillInfo | null) => {
    setImageSkillInfo(target);
    setImageSkillEnabled(
      Boolean(
        (target?.installed && target?.enabledInCodex) ||
          target?.mcpEnabledInCodex,
      ),
    );
  }, []);

  const loadBootstrap = useCallback(
    async (silent = false) => {
      syncingRef.current = true;
      setSyncing(true);
      setSyncError(null);
      try {
        const [data, plansRes, builtinImageSkill] = await Promise.all([
          oioiAccountApi.bootstrap(),
          typeof oioiAccountApi.listPlans === "function"
            ? oioiAccountApi.listPlans().catch(() => null)
            : Promise.resolve(null),
          fetchBuiltinImageSkill().catch(() => undefined),
        ]);
        const nowMs = Date.now();
        lastStatusRefreshAtRef.current = nowMs;
        setNowUnixSeconds(Math.floor(nowMs / 1000));
        if (plansRes) {
          setPlansByNewapiId(buildPlansMap(plansRes.items));
          plansLoadedRef.current = true;
        }
        if (builtinImageSkill !== undefined) {
          syncImageSkillInfo(builtinImageSkill);
        }
        setBootstrap(data);
        if (
          data.desktopZhEntitlement?.paywallEnabled &&
          !data.desktopZhEntitlement.unlocked
        ) {
          setZhLaunchEnabled(false);
        }
        setSession({
          authenticated: true,
          origin: data.origin,
          user: data.user,
        });
        onAuthStateChange?.(true);
        onUnreadPortalCountChange?.(data.unreadPortalCount ?? 0);
        onProvidersMutated?.();
        if (!silent) {
          toast.success(
            data.syncedToLive === false
              ? "已刷新 OiOi 托管配置（当前仍保持其他算力模式）"
              : "已同步 OiOi 托管配置到 Codex",
          );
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
          setPlansByNewapiId({});
          setSelectedSubId(null);
          plansLoadedRef.current = false;
          onAuthStateChange?.(false);
          onUnreadPortalCountChange?.(0);
        }
      } finally {
        syncingRef.current = false;
        setSyncing(false);
      }
    },
    [
      onAuthStateChange,
      onProvidersMutated,
      onUnreadPortalCountChange,
      syncImageSkillInfo,
    ],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [sess, zhEnabled, builtinImageSkill] = await Promise.all([
          oioiAccountApi.getSession(),
          typeof oioiAccountApi.getDesktopZhLaunch === "function"
            ? oioiAccountApi.getDesktopZhLaunch().catch(() => null)
            : Promise.resolve(null),
          fetchBuiltinImageSkill().catch(() => undefined),
        ]);
        if (cancelled) return;
        if (typeof zhEnabled === "boolean") {
          setZhLaunchEnabled(zhEnabled);
        }
        if (builtinImageSkill !== undefined) {
          syncImageSkillInfo(builtinImageSkill);
        }
        setSession(sess);
        onAuthStateChange?.(Boolean(sess.authenticated));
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
  }, [loadBootstrap, onAuthStateChange, syncImageSkillInfo]);

  const handleLogin = useCallback(async () => {
    setLoggingIn(true);
    setSyncError(null);
    try {
      const data = await oioiAccountApi.login(
        import.meta.env.DEV ? originInput : undefined,
      );
      const nowMs = Date.now();
      lastStatusRefreshAtRef.current = nowMs;
      setNowUnixSeconds(Math.floor(nowMs / 1000));
      setBootstrap(data);
      setSession({
        authenticated: true,
        origin: data.origin,
        user: data.user,
      });
      onAuthStateChange?.(true);
      onUnreadPortalCountChange?.(data.unreadPortalCount ?? 0);
      onProvidersMutated?.();
      toast.success("登录成功，已自动配置 Codex 与 ~/.codex/");
    } catch (err) {
      const msg = errorMessage(err, "登录 OiOi 账号失败");
      setSyncError(msg);
      toast.error(msg);
    } finally {
      setLoggingIn(false);
    }
  }, [
    onAuthStateChange,
    onProvidersMutated,
    onUnreadPortalCountChange,
    originInput,
  ]);

  const handledLoginNonceRef = useRef(loginRequestNonce);
  useEffect(() => {
    if (
      loginRequestNonce > 0 &&
      loginRequestNonce !== handledLoginNonceRef.current
    ) {
      handledLoginNonceRef.current = loginRequestNonce;
      if (!session?.authenticated && !loggingIn) {
        void handleLogin();
      }
    }
  }, [handleLogin, loggingIn, loginRequestNonce, session?.authenticated]);

  const refreshStatus = useCallback(
    async (silent = false) => {
      if (
        refreshingStatusRef.current ||
        syncingRef.current ||
        !hasBootstrapRef.current
      ) {
        return;
      }
      refreshingStatusRef.current = true;
      setRefreshingStatus(true);
      if (!silent) {
        setSyncError(null);
      }
      try {
        const next = await oioiAccountApi.status();
        const nowMs = Date.now();
        lastStatusRefreshAtRef.current = nowMs;
        setNowUnixSeconds(Math.floor(nowMs / 1000));
        setBootstrap((prev) =>
          prev
            ? {
                ...prev,
                account: mergeAccountSummary(prev.account, next.account),
                balance: next.balance,
                subscription: next.subscription ?? prev.subscription,
                groups: next.groups,
                unreadPortalCount:
                  next.unreadPortalCount ?? prev.unreadPortalCount,
                desktopZhEntitlement:
                  next.desktopZhEntitlement ?? prev.desktopZhEntitlement,
              }
            : prev,
        );
        if (
          next.desktopZhEntitlement?.paywallEnabled &&
          !next.desktopZhEntitlement.unlocked
        ) {
          setZhLaunchEnabled(false);
        }
        if (typeof next.unreadPortalCount === "number") {
          onUnreadPortalCountChange?.(next.unreadPortalCount);
        }
        if (!silent) {
          toast.success(t("oioiAccount.statusRefreshed"));
        }
      } catch (err) {
        if (!silent) {
          const msg = errorMessage(err, t("oioiAccount.statusRefreshFailed"));
          setSyncError(msg);
          toast.error(msg);
        }
      } finally {
        refreshingStatusRef.current = false;
        setRefreshingStatus(false);
      }
    },
    [onUnreadPortalCountChange, t],
  );

  const isAuthenticated = Boolean(session?.authenticated);
  const hasBootstrap = Boolean(bootstrap);
  const hasActiveSub = Boolean(bootstrap?.subscription?.hasActive);

  const loadPlanCatalog = useCallback(async (force = false) => {
    if (typeof oioiAccountApi.listPlans !== "function") return;
    if (plansFetchingRef.current) return;
    if (plansLoadedRef.current && !force) return;
    plansFetchingRef.current = true;
    try {
      const res = await oioiAccountApi.listPlans();
      setPlansByNewapiId(buildPlansMap(res.items));
      plansLoadedRef.current = true;
    } catch {
      // 套餐展示规格拉取失败时静默降级，使用订阅自带数据推算
    } finally {
      plansFetchingRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!isAuthenticated || !hasBootstrap || !hasActiveSub) return;
    void loadPlanCatalog(false);
  }, [hasActiveSub, hasBootstrap, isAuthenticated, loadPlanCatalog]);

  useEffect(() => {
    if (!isAuthenticated || !hasBootstrap || !hasActiveSub) return;
    const syncClock = () => {
      if (document.visibilityState === "hidden") return;
      setNowUnixSeconds(Math.floor(Date.now() / 1000));
    };
    const timer = window.setInterval(syncClock, COUNTDOWN_TICK_INTERVAL_MS);
    document.addEventListener("visibilitychange", syncClock);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", syncClock);
    };
  }, [hasActiveSub, hasBootstrap, isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated || !hasBootstrap) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      void refreshStatus(true);
    }, QUOTA_AUTO_REFRESH_INTERVAL_MS);
    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      if (
        Date.now() - lastStatusRefreshAtRef.current >=
        QUOTA_AUTO_REFRESH_INTERVAL_MS
      ) {
        void refreshStatus(true);
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [hasBootstrap, isAuthenticated, refreshStatus]);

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

  const handleSubscriptionUpdated = useCallback(
    (
      nextSubscription?: OiOiSubscriptionSummary | null,
      nextBalance?: OiOiBalanceSummary | null,
    ) => {
      if (nextSubscription || nextBalance) {
        setBootstrap((prev) =>
          prev
            ? {
                ...prev,
                subscription: nextSubscription ?? prev.subscription,
                balance: nextBalance ?? prev.balance,
              }
            : prev,
        );
      }
      void oioiAccountApi
        .status()
        .then((next) => {
          const nowMs = Date.now();
          lastStatusRefreshAtRef.current = nowMs;
          setNowUnixSeconds(Math.floor(nowMs / 1000));
          setBootstrap((prev) =>
            prev
              ? {
                  ...prev,
                  account: mergeAccountSummary(prev.account, next.account),
                  balance: next.balance,
                  subscription: next.subscription ?? prev.subscription,
                  groups: next.groups,
                  unreadPortalCount:
                    next.unreadPortalCount ?? prev.unreadPortalCount,
                  desktopZhEntitlement:
                    next.desktopZhEntitlement ?? prev.desktopZhEntitlement,
                }
              : prev,
          );
          if (
            next.desktopZhEntitlement?.paywallEnabled &&
            !next.desktopZhEntitlement.unlocked
          ) {
            setZhLaunchEnabled(false);
          }
          if (typeof next.unreadPortalCount === "number") {
            onUnreadPortalCountChange?.(next.unreadPortalCount);
          }
          void loadPlanCatalog(true);
        })
        .catch(() => undefined);
    },
    [loadPlanCatalog, onUnreadPortalCountChange],
  );

  const handleOpenHome = async () => {
    try {
      await settingsApi.openExternal(OIOI_HOME_URL);
    } catch (err) {
      toast.error(errorMessage(err, t("oioiAccount.openHomeFailed")));
    }
  };

  const handleOpenDesktopApp = async (forceRestart = false) => {
    if (launchingApp) return;
    setLaunchingApp(true);
    try {
      const res = await oioiAccountApi.openDesktopApp({ forceRestart });
      if (res.outcome !== "alreadyRunningNeedsRestart") {
        setRestartConfirmApp(null);
      }
      handleDesktopLaunchOutcome(res, t, (appName) => {
        setRestartConfirmApp(appName);
      });
    } catch (err) {
      setRestartConfirmApp(null);
      const raw = errorMessage(err, t("oioiAccount.launchAppFailed"));
      if (raw.startsWith(DESKTOP_APP_NOT_INSTALLED_PREFIX)) {
        const clean =
          raw.slice(DESKTOP_APP_NOT_INSTALLED_PREFIX.length).trim() ||
          t("oioiAccount.launchAppFailed");
        toast.info(clean);
        setEnvCheckOpen(true);
      } else {
        toast.error(raw);
      }
    } finally {
      setLaunchingApp(false);
    }
  };

  const handleDesktopZhUnlocked = useCallback(
    async (nextEntitlement?: OiOiDesktopZhEntitlement | null) => {
      if (nextEntitlement) {
        setBootstrap((prev) =>
          prev ? { ...prev, desktopZhEntitlement: nextEntitlement } : prev,
        );
      } else {
        void refreshStatus(true);
      }
      try {
        const saved = await oioiAccountApi.setDesktopZhLaunch(true);
        const enabled = Boolean(saved);
        setZhLaunchEnabled(enabled);
        toast.success(
          t(
            enabled
              ? "oioiAccount.zhUnlockSuccessAndEnabledToast"
              : "oioiAccount.zhUnlockSuccessToast",
          ),
        );
      } catch {
        toast.success(t("oioiAccount.zhUnlockSuccessToast"));
      }
    },
    [refreshStatus, t],
  );

  const handleToggleZhLaunch = async (checked: boolean) => {
    if (savingZhLaunch) return;
    if (checked && isDesktopZhLocked) {
      setDesktopZhUnlockOpen(true);
      return;
    }
    const prev = zhLaunchEnabled;
    setZhLaunchEnabled(checked);
    setSavingZhLaunch(true);
    try {
      const saved = await oioiAccountApi.setDesktopZhLaunch(checked);
      const nextValue = Boolean(saved);
      setZhLaunchEnabled(nextValue);
      toast.success(
        t(
          nextValue
            ? "oioiAccount.zhLaunchEnabledToast"
            : "oioiAccount.zhLaunchDisabledToast",
        ),
      );
    } catch (err) {
      setZhLaunchEnabled(prev);
      const msg = errorMessage(err, t("oioiAccount.zhLaunchSaveFailed"));
      if (msg.includes(DESKTOP_ZH_UNLOCK_REQUIRED_PREFIX)) {
        setDesktopZhUnlockOpen(true);
        toast.info(
          msg.replace(DESKTOP_ZH_UNLOCK_REQUIRED_PREFIX, "").trim() ||
            t("oioiAccount.zhUnlockRequiredToast"),
        );
      } else {
        toast.error(msg);
      }
    } finally {
      setSavingZhLaunch(false);
    }
  };

  const handleToggleImageSkill = async (checked: boolean) => {
    if (savingImageSkill) return;
    const prevEnabled = imageSkillEnabled;
    const prevInfo = imageSkillInfo;
    setImageSkillEnabled(checked);
    setSavingImageSkill(true);
    try {
      if (checked) {
        // 若用户本机已存在非内置的同名自定义技能目录，仅切换启用开关以免覆盖用户目录；
        // 其余情况一律调用 installBuiltin 作为双重保险，补装缺失文件或修复同步状态。
        if (
          prevInfo?.installed &&
          prevInfo.installedId &&
          prevInfo.installedId !== BUILTIN_IMAGE_SKILL_ID
        ) {
          await skillsApi.toggleApp(prevInfo.installedId, "codex", true);
        } else {
          await skillsApi.installBuiltin(BUILTIN_IMAGE_SKILL_ID, "codex");
        }
      } else if (prevInfo?.installed && prevInfo.installedId) {
        await skillsApi.toggleApp(prevInfo.installedId, "codex", false);
      } else if (prevInfo?.mcpEnabledInCodex) {
        await mcpApi.toggleApp(BUILTIN_IMAGE_MCP_ID, "codex", false);
      }

      const latest = await fetchBuiltinImageSkill().catch(() => null);
      if (latest) {
        syncImageSkillInfo(latest);
      }
      onSkillsMutated?.();
      toast.success(
        t(
          checked
            ? "oioiAccount.imageSkillEnabledToast"
            : "oioiAccount.imageSkillDisabledToast",
        ),
      );
    } catch (err) {
      setImageSkillEnabled(prevEnabled);
      setImageSkillInfo(prevInfo);
      toast.error(errorMessage(err, t("oioiAccount.imageSkillSaveFailed")));
    } finally {
      setSavingImageSkill(false);
    }
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await oioiAccountApi.logout();
      setSession({ authenticated: false, origin: originInput, user: null });
      setBootstrap(null);
      setPlansByNewapiId({});
      setSelectedSubId(null);
      plansLoadedRef.current = false;
      setSyncError(null);
      onAuthStateChange?.(false);
      onUnreadPortalCountChange?.(0);
      toast.success("已退出 OiOi 生态账号");
    } catch (err) {
      toast.error(errorMessage(err, "退出登录失败"));
    } finally {
      setLoggingOut(false);
    }
  };

  if (initializing) {
    return (
      <section className={cn(PANEL_SHELL_CLASS, "p-5 sm:p-6")}>
        <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
          <RefreshCw className="h-4 w-4 animate-spin" />
          <span>{t("oioiAccount.checkingSession")}</span>
        </div>
      </section>
    );
  }

  if (!session?.authenticated) {
    return (
      <section className={cn(PANEL_SHELL_CLASS, "p-5 sm:p-6")}>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Sparkles className="h-4 w-4 text-zinc-950 dark:text-white" />
              <h2 className="text-base font-semibold tracking-tight text-zinc-950 dark:text-white">
                {t("oioiAccount.setupTitle")}
              </h2>
              <Badge
                variant="outline"
                className="rounded-full border-zinc-200/80 bg-zinc-100/80 px-2.5 py-0.5 text-[11px] font-normal text-zinc-600 dark:border-white/[0.12] dark:bg-[#222222] dark:text-[#cccccc]"
              >
                {t("oioiAccount.noKeyBadge")}
              </Badge>
            </div>
            <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
              {t("oioiAccount.setupDescPrefix")}
              <code className="rounded-md bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-900 dark:bg-[#222222] dark:text-white">
                ~/.codex/config.toml
              </code>
              {t("oioiAccount.setupDescAnd")}
              <code className="rounded-md bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-900 dark:bg-[#222222] dark:text-white">
                auth.json
              </code>
              {t("oioiAccount.setupDescSuffix")}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              className={ACTION_PILL_CLASS}
              onClick={() => setEnvCheckOpen(true)}
            >
              <Activity className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
              <span>{t("oioiAccount.envCheck")}</span>
            </button>
            {import.meta.env.DEV ? (
              <button
                type="button"
                className={ACTION_PILL_CLASS}
                onClick={() => setShowOriginPicker((v) => !v)}
                disabled={loggingIn}
              >
                <span>{t("oioiAccount.environment")}</span>
                {showOriginPicker ? (
                  <ChevronUp className="h-3.5 w-3.5 opacity-75" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 opacity-75" />
                )}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void handleLogin()}
              disabled={loggingIn}
              className={PRIMARY_PILL_CLASS}
            >
              {loggingIn ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  <span>{t("oioiAccount.waitingAuth")}</span>
                </>
              ) : (
                <>
                  <LogIn className="h-3.5 w-3.5" />
                  <span>{t("oioiAccount.loginButton")}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {import.meta.env.DEV && showOriginPicker ? (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-black/[0.06] pt-4 dark:border-white/[0.08]">
            <span className="text-xs text-[#6e6e6e] dark:text-[#999]">
              {t("oioiAccount.originLabel")}
            </span>
            {OIOI_ORIGIN_PRESETS.map((preset) => (
              <button
                key={preset.value}
                type="button"
                onClick={() => setOriginInput(preset.value)}
                disabled={loggingIn}
                className={cn(
                  "rounded-full px-3 py-1 text-xs font-medium transition-colors",
                  originInput === preset.value
                    ? "bg-[#0d0d0d] text-white dark:bg-white dark:text-[#0d0d0d]"
                    : "bg-[#f4f4f2] text-[#5d5d5d] hover:text-[#0d0d0d] dark:bg-[#222222] dark:text-[#a3a3a3] dark:hover:text-white",
                )}
              >
                {preset.label}
              </button>
            ))}
            <Input
              value={originInput}
              onChange={(e) => setOriginInput(e.target.value)}
              placeholder="https://oioiart.com"
              className="h-8 w-56 rounded-full border-black/[0.1] bg-[#f9f9f8] px-3 text-xs dark:border-white/[0.12] dark:bg-[#1c1c1c]"
              disabled={loggingIn}
            />
          </div>
        ) : null}

        {syncError ? (
          <div className="mt-4 rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-xs text-destructive">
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
    t("oioiAccount.defaultUser");
  const initialChar = displayName.slice(0, 1).toUpperCase();
  const groupList = bootstrap?.groups ?? [];
  const originHost = (bootstrap?.origin || session.origin).replace(
    /^https?:\/\//,
    "",
  );
  const readyTip = [
    bootstrap?.account.newapiUsername
      ? `${t("oioiAccount.managedAccountPrefix")}${bootstrap.account.newapiUsername}`
      : "",
    !IS_AGENT_EDITION ? originHost : "",
    bootstrap?.maskedApiKey ?? "",
  ]
    .filter(Boolean)
    .join(" · ");

  const newapiUserId = bootstrap?.account.newapiUserId ?? 0;
  const newapiUsername = bootstrap?.account.newapiUsername?.trim() || "";

  const handleCopyUserId = async () => {
    const userIdCopyValue =
      newapiUserId > 0 ? String(newapiUserId) : newapiUsername;
    if (!userIdCopyValue) return;
    try {
      await copyText(userIdCopyValue);
      setCopiedUserId(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedUserId(false);
        copyTimerRef.current = null;
      }, 2000);
      toast.success(t("oioiAccount.userIdCopied", { value: userIdCopyValue }));
    } catch {
      toast.error(t("oioiAccount.copyUserIdFailed"));
    }
  };

  return (
    <section className={PANEL_SHELL_CLASS}>
      {/* 1. Top Row: Account Identity, Mode Switcher & Quick Actions */}
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-zinc-100 px-5 py-4 dark:border-white/[0.08] sm:px-7 sm:py-5">
        <div className="flex min-w-0 items-center gap-3.5">
          <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-zinc-950 text-[15px] font-semibold text-white shadow-sm ring-4 ring-zinc-100 dark:bg-white dark:text-zinc-950 dark:ring-white/[0.08]">
            {initialChar}
            <span
              aria-hidden="true"
              className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#161616]"
            />
          </div>
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="truncate text-[16px] font-semibold tracking-tight text-zinc-950 dark:text-white">
                {displayName}
              </span>
              <HoverTip content={readyTip || t("oioiAccount.codexReady")}>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50/90 px-2.5 py-0.5 font-mono text-[12px] font-medium text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-400">
                  <Check
                    className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400"
                    strokeWidth={2.4}
                  />
                  <span>{t("oioiAccount.codexReady")}</span>
                </span>
              </HoverTip>
            </div>
            {newapiUserId > 0 || newapiUsername ? (
              <div className="mt-0.5 flex min-w-0 items-center">
                <HoverTip content={t("oioiAccount.copyUserIdTip")}>
                  <button
                    type="button"
                    onClick={() => void handleCopyUserId()}
                    className="group inline-flex max-w-full items-center gap-1.5 rounded-md font-mono text-[12px] text-zinc-400 transition-colors hover:text-zinc-700 dark:text-zinc-400 dark:hover:text-white"
                  >
                    <span className="truncate">
                      {newapiUserId > 0
                        ? t("oioiAccount.userIdLabel", { id: newapiUserId })
                        : newapiUsername}
                      {newapiUserId > 0 && newapiUsername
                        ? ` · ${newapiUsername}`
                        : ""}
                    </span>
                    {copiedUserId ? (
                      <Check className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-70" />
                    )}
                  </button>
                </HoverTip>
              </div>
            ) : null}
          </div>
        </div>

        {modeTabsSlotRef ? (
          <div
            ref={modeTabsSlotRef}
            className="order-3 flex w-full flex-wrap items-center justify-center gap-1.5 empty:hidden lg:order-2 lg:w-auto"
          />
        ) : null}

        <div className="order-2 flex flex-wrap items-center gap-2 lg:order-3">
          {!IS_AGENT_EDITION ? (
            <button
              type="button"
              className={PRIMARY_PILL_CLASS}
              onClick={() => void handleOpenHome()}
            >
              <ExternalLink className="h-3.5 w-3.5" strokeWidth={2} />
              <span>{t("oioiAccount.enterHome")}</span>
            </button>
          ) : null}

          {!bootstrap ? (
            <button
              type="button"
              className={ACTION_PILL_CLASS}
              onClick={() => setEnvCheckOpen(true)}
            >
              <Activity
                className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400"
                strokeWidth={2}
              />
              <span>{t("oioiAccount.envCheck")}</span>
            </button>
          ) : null}

          <button
            type="button"
            className={ACTION_PILL_CLASS}
            onClick={() => void loadBootstrap(false)}
            disabled={syncing}
          >
            <RefreshCw
              className={cn(
                "h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400",
                syncing && "animate-spin",
              )}
              strokeWidth={2}
            />
            <span>{t("oioiAccount.resync")}</span>
          </button>

          <div className="mx-0.5 hidden h-4 w-px bg-zinc-200 dark:bg-white/[0.12] sm:block" />

          <button
            type="button"
            onClick={() => void handleLogout()}
            disabled={loggingOut}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-zinc-500 transition-all duration-150 hover:bg-red-50 hover:text-red-600 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-red-500/10 dark:hover:text-red-400"
          >
            <LogOut className="h-3.5 w-3.5" strokeWidth={2} />
            <span>{t("oioiAccount.logout")}</span>
          </button>
        </div>
      </header>

      {syncError ? (
        <div className="px-5 pt-4 sm:px-6">
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-xs text-destructive">
            <span>{syncError}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 rounded-full text-xs"
              onClick={() => void loadBootstrap(false)}
              disabled={syncing}
            >
              {t("oioiAccount.retrySync")}
            </Button>
          </div>
        </div>
      ) : null}

      {/* 2. Body: 12-Column Bento Grid */}
      {bootstrap ? (
        <div className="grid grid-cols-1 gap-4 p-5 sm:p-6 lg:grid-cols-12">
          {/* Left Card (7 cols): Subscription & Quota Monitoring */}
          {(() => {
            const sub = bootstrap.subscription;
            const hasSub = Boolean(sub?.hasActive);
            const subUnavailable = Boolean(!hasSub && sub?.unavailable);
            const activeSubs: OiOiActiveSubscriptionItem[] =
              hasSub && sub
                ? sub.activeSubscriptions && sub.activeSubscriptions.length > 0
                  ? sortActiveSubscriptions(sub.activeSubscriptions)
                  : [
                      {
                        id: 0,
                        planId: 0,
                        planTitle:
                          sub.primaryPlanTitle ||
                          t("oioiAccount.activeSubscriptionFallback"),
                        status: "active",
                        unlimitedQuota: sub.unlimitedQuota,
                        amountTotalUnits: sub.totalQuotaUnits,
                        amountUsedUnits: sub.usedQuotaUnits,
                        amountRemainUnits: sub.remainQuotaUnits,
                        totalUsd: sub.totalUsd,
                        usedUsd: sub.usedUsd,
                        remainingUsd: sub.remainingUsd,
                        startTime: 0,
                        endTime: sub.primaryEndTime ?? 0,
                        lastResetTime: 0,
                        nextResetTime: sub.nextResetTime ?? 0,
                        allowWalletOverflow: true,
                      },
                    ]
                : [];
            const activeItem =
              activeSubs.find((item) => item.id === selectedSubId) ??
              activeSubs[0];
            const matchedPlan =
              activeItem && activeItem.planId > 0
                ? plansByNewapiId[activeItem.planId]
                : undefined;
            const resolved = activeItem
              ? resolveSubscriptionQuota(
                  activeItem,
                  matchedPlan,
                  nowUnixSeconds,
                )
              : null;

            const titleCounts = new Map<string, number>();
            for (const item of activeSubs) {
              titleCounts.set(
                item.planTitle,
                (titleCounts.get(item.planTitle) ?? 0) + 1,
              );
            }
            const titleIndexes = new Map<string, number>();

            const activeEndTime = activeItem?.endTime ?? sub?.primaryEndTime;
            const endDateText = formatUnixDate(activeEndTime, uiLang, true);
            const resetDateText = resolved?.hasWeeklyLimit
              ? formatUnixDate(resolved.nextResetTime, uiLang, true)
              : "";
            const weeklyResetCountdown =
              hasSub && resolved?.hasWeeklyLimit
                ? formatWeeklyResetCountdown(
                    resolved.nextResetTime,
                    nowUnixSeconds,
                    uiLang,
                  )
                : "";
            const tipParts: string[] = [];
            if (hasSub && endDateText) {
              tipParts.push(
                `${t("oioiAccount.expiresAtPrefix")}${endDateText}`,
              );
            }
            if (hasSub && resetDateText) {
              tipParts.push(
                `${t("oioiAccount.nextResetPrefix")}${resetDateText}`,
              );
            }
            tipParts.push(t("oioiAccount.autoRefreshQuotaHint"));
            tipParts.push(t("oioiAccount.refreshStatusTip"));

            const countdownNode = weeklyResetCountdown ? (
              <div className="inline-flex max-w-full items-center gap-1.5 text-[12px] text-zinc-500 dark:text-zinc-400">
                <Clock className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                <span className="truncate font-mono font-medium text-zinc-600 tabular-nums dark:text-zinc-300">
                  {weeklyResetCountdown}
                </span>
              </div>
            ) : null;

            const quotaLayout =
              hasSub && activeItem && resolved
                ? resolved.hasWeeklyLimit
                  ? "dual"
                  : resolved.unlimitedTotal
                    ? "unlimited"
                    : "single"
                : "empty";

            return (
              <div
                className={cn(BENTO_CARD_CLASS, "flex flex-col lg:col-span-7")}
              >
                {/* Card Header: Plan Title + Refresh Metadata */}
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={cn(
                        "flex h-6 w-6 shrink-0 items-center justify-center rounded-md",
                        hasSub
                          ? "bg-amber-100/80 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400"
                          : "bg-zinc-200/70 text-zinc-500 dark:bg-white/10 dark:text-zinc-400",
                      )}
                    >
                      <Crown className="h-3.5 w-3.5" strokeWidth={2} />
                    </span>
                    <span className="truncate text-[15px] font-semibold text-zinc-900 dark:text-white">
                      {hasSub && activeItem
                        ? activeItem.planTitle ||
                          t("oioiAccount.activeSubscriptionFallback")
                        : subUnavailable
                          ? t("oioiAccount.subscriptionUnavailable")
                          : t("oioiAccount.currentSubscription")}
                    </span>
                    {hasSub && activeSubs.length > 1 ? (
                      <span className="shrink-0 rounded-md border border-zinc-200/80 bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-500 dark:border-white/10 dark:bg-[#141414] dark:text-zinc-400">
                        {t("oioiAccount.activePlanCount", {
                          count: activeSubs.length,
                        })}
                      </span>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 items-center gap-2.5 text-[12px] text-zinc-400 dark:text-zinc-400">
                    <span className="hidden sm:inline">
                      {t("oioiAccount.autoRefreshQuotaHint")}
                    </span>
                    <span className="hidden h-3 w-px bg-zinc-200 dark:bg-white/10 sm:inline-block" />
                    <HoverTip content={tipParts.join(" · ")}>
                      <button
                        type="button"
                        onClick={() => void refreshStatus(false)}
                        disabled={refreshingStatus || syncing}
                        className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white px-2.5 py-0.5 font-mono text-[12px] font-medium text-zinc-600 ring-1 ring-inset ring-zinc-200/80 transition-colors hover:bg-zinc-50 hover:text-zinc-950 disabled:opacity-50 dark:bg-[#141414] dark:text-zinc-300 dark:ring-white/10 dark:hover:bg-white/[0.08] dark:hover:text-white"
                      >
                        {refreshingStatus ? (
                          <RefreshCw className="h-3 w-3 animate-spin text-zinc-400" />
                        ) : (
                          <Clock className="h-3 w-3 text-zinc-400" />
                        )}
                        <span>
                          {hasSub
                            ? formatRemainingDays(
                                activeEndTime,
                                nowUnixSeconds,
                                uiLang,
                              )
                            : t("oioiAccount.refreshStatusTip")}
                        </span>
                      </button>
                    </HoverTip>
                  </div>
                </div>

                {/* Multi-Plan Segmented Pill Control */}
                {hasSub && activeSubs.length > 1 && activeItem ? (
                  <div
                    role="tablist"
                    aria-label={t("oioiAccount.activePlansTabList")}
                    className="mt-4 inline-flex shrink-0 flex-wrap items-center gap-0.5 self-start rounded-full border border-zinc-200/80 bg-zinc-100/90 p-0.5 dark:border-white/[0.08] dark:bg-white/[0.06]"
                  >
                    {activeSubs.map((item) => {
                      const selected = item.id === activeItem.id;
                      const count = titleCounts.get(item.planTitle) ?? 0;
                      let tabLabel = item.planTitle;
                      if (count > 1) {
                        const nextIdx =
                          (titleIndexes.get(item.planTitle) ?? 0) + 1;
                        titleIndexes.set(item.planTitle, nextIdx);
                        tabLabel = `${item.planTitle} #${nextIdx}`;
                      }
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="tab"
                          aria-selected={selected}
                          onClick={() => setSelectedSubId(item.id)}
                          className={cn(
                            "max-w-[140px] truncate rounded-full px-3.5 py-1 text-[12px] font-medium transition-all duration-150",
                            selected
                              ? "bg-zinc-950 text-white shadow-sm dark:bg-white dark:text-zinc-950"
                              : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white",
                          )}
                        >
                          {tabLabel}
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {/* Inner White Quota Metrics Card */}
                <div
                  data-quota-layout={quotaLayout}
                  className={cn(
                    "mt-4 flex flex-1 flex-col justify-center rounded-xl border border-zinc-200/70 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-white/[0.08] dark:bg-[#141414] dark:shadow-none",
                    quotaLayout === "dual"
                      ? "space-y-4 p-4"
                      : quotaLayout === "empty"
                        ? "relative overflow-hidden bg-gradient-to-b from-amber-50/60 via-white to-white px-6 py-8 text-center dark:from-amber-500/[0.07] dark:via-[#141414] dark:to-[#141414]"
                        : "px-5 py-5",
                  )}
                >
                  {hasSub && activeItem && resolved ? (
                    resolved.hasWeeklyLimit ? (
                      <>
                        <div>
                          <div className="flex items-baseline justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="text-[13px] font-medium text-zinc-700 dark:text-zinc-200">
                                {t("oioiAccount.weeklyLimitLabel")}
                              </span>
                              <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] font-medium text-zinc-500 dark:bg-white/10 dark:text-zinc-300">
                                {t("oioiAccount.weeklyRefreshBadge")}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-baseline gap-1 font-mono text-[13px] tabular-nums">
                              <span className="text-[15px] font-semibold text-zinc-950 dark:text-white">
                                {formatShortQuotaUsd(
                                  resolved.weeklyRemainingUsd,
                                )}
                              </span>
                              <span className="text-zinc-400 dark:text-zinc-400">
                                / {formatShortQuotaUsd(resolved.weeklyTotalUsd)}
                              </span>
                            </div>
                          </div>
                          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-white/10">
                            <div
                              data-quota-bar="weekly"
                              className="h-full rounded-full bg-blue-500 transition-all duration-500 ease-out dark:bg-blue-400"
                              style={{ width: `${resolved.weeklyPct}%` }}
                            />
                          </div>
                        </div>

                        <div className="h-px bg-zinc-100 dark:bg-white/[0.07]" />

                        <div>
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-[13px] font-medium text-zinc-700 dark:text-zinc-200">
                              {t("oioiAccount.totalQuotaLabel")}
                            </span>
                            <div className="flex shrink-0 items-baseline gap-1 font-mono text-[13px] tabular-nums">
                              <span className="text-[15px] font-semibold text-zinc-950 dark:text-white">
                                {formatShortQuotaUsd(
                                  resolved.totalRemainingUsd,
                                )}
                              </span>
                              <span className="text-zinc-400 dark:text-zinc-400">
                                / {formatShortQuotaUsd(resolved.totalCapUsd)}
                              </span>
                            </div>
                          </div>
                          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-white/10">
                            <div
                              data-quota-bar="total"
                              className="h-full rounded-full bg-emerald-500 transition-all duration-500 ease-out dark:bg-emerald-400"
                              style={{ width: `${resolved.totalPct}%` }}
                            />
                          </div>
                        </div>
                      </>
                    ) : resolved.unlimitedTotal ? (
                      <div>
                        <div className="text-[24px] font-semibold leading-tight tracking-tight text-zinc-950 dark:text-white">
                          {t("oioiAccount.unlimitedQuota")}
                        </div>
                        <div className="mt-1.5 truncate font-mono text-[13px] text-zinc-500 tabular-nums dark:text-zinc-400">
                          {t("oioiAccount.usedQuota", {
                            value: formatShortQuotaUsd(resolved.usedUsd),
                          })}
                        </div>
                      </div>
                    ) : (
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-medium text-zinc-500 dark:text-zinc-400">
                            {t("oioiAccount.totalQuotaLabel")}
                          </span>
                          <span
                            className={cn(
                              "rounded-full px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums",
                              resolved.totalPct > 0
                                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                                : "bg-zinc-100 text-zinc-500 dark:bg-white/10 dark:text-zinc-400",
                            )}
                          >
                            {formatQuotaPercent(resolved.totalPct)}
                          </span>
                        </div>
                        <div className="mt-2.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                          <div className="flex shrink-0 items-baseline gap-1.5 font-mono tabular-nums">
                            <span className="text-[28px] font-semibold leading-none tracking-tight text-zinc-950 dark:text-white">
                              {formatShortQuotaUsd(resolved.totalRemainingUsd)}
                            </span>
                            <span className="text-[14px] font-medium text-zinc-400 dark:text-zinc-400">
                              / {formatShortQuotaUsd(resolved.totalCapUsd)}
                            </span>
                          </div>
                          <span className="font-mono text-[12px] text-zinc-400 tabular-nums dark:text-zinc-400">
                            {t("oioiAccount.usedQuota", {
                              value: formatShortQuotaUsd(resolved.usedUsd),
                            })}
                          </span>
                        </div>
                        <div className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-white/10">
                          <div
                            data-quota-bar="total"
                            className="h-full rounded-full bg-emerald-500 transition-all duration-500 ease-out dark:bg-emerald-400"
                            style={{ width: `${resolved.totalPct}%` }}
                          />
                        </div>
                      </div>
                    )
                  ) : (
                    <div className="flex flex-col items-center justify-center text-center">
                      <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-amber-200/80 bg-amber-50 text-amber-600 shadow-[0_2px_10px_-3px_rgba(245,158,11,0.35)] dark:border-amber-500/25 dark:bg-amber-500/15 dark:text-amber-400 dark:shadow-none">
                        {subUnavailable ? (
                          <RefreshCw className="h-5 w-5" strokeWidth={2} />
                        ) : (
                          <Crown className="h-5 w-5" strokeWidth={2} />
                        )}
                      </span>
                      <div
                        className={cn(
                          "mt-3.5 text-[17px] font-semibold tracking-tight",
                          subUnavailable
                            ? "text-amber-600 dark:text-amber-400"
                            : "text-zinc-950 dark:text-white",
                        )}
                      >
                        {subUnavailable
                          ? t("oioiAccount.subscriptionUnavailable")
                          : t("oioiAccount.noActiveSubscription")}
                      </div>
                      <div className="mt-1.5 max-w-[300px] text-[13px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                        {subUnavailable
                          ? t("oioiAccount.subscriptionUnavailableHint")
                          : IS_AGENT_EDITION
                            ? t("oioiAccount.noSubStartHintAgent")
                            : t("oioiAccount.noSubStartHint")}
                      </div>
                      <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => setTopUpOpen(true)}
                          className="group inline-flex h-11 min-w-[168px] items-center justify-center gap-2 rounded-full bg-zinc-950 px-6 text-[14px] font-semibold text-white shadow-[0_8px_20px_-8px_rgba(9,9,11,0.55)] transition-all duration-150 hover:-translate-y-[1px] hover:bg-zinc-800 hover:shadow-[0_10px_24px_-8px_rgba(9,9,11,0.65)] active:translate-y-0 active:scale-[0.98] dark:bg-white dark:text-zinc-950 dark:shadow-[0_8px_20px_-8px_rgba(255,255,255,0.22)] dark:hover:bg-zinc-200"
                        >
                          <Crown
                            className="h-4 w-4 text-amber-300 dark:text-amber-500"
                            strokeWidth={2.2}
                          />
                          <span>
                            {IS_AGENT_EDITION
                              ? t("oioiAccount.activateWithCode")
                              : t("oioiAccount.subscribePlan")}
                          </span>
                          <ArrowRight
                            className="h-4 w-4 opacity-80 transition-transform duration-150 group-hover:translate-x-0.5"
                            strokeWidth={2}
                          />
                        </button>
                        {subUnavailable ? (
                          <button
                            type="button"
                            onClick={() => void refreshStatus(false)}
                            disabled={refreshingStatus || syncing}
                            className={cn(ACTION_PILL_CLASS, "h-11 px-4")}
                          >
                            <RefreshCw
                              className={cn(
                                "h-3.5 w-3.5",
                                refreshingStatus && "animate-spin",
                              )}
                              strokeWidth={2}
                            />
                            <span>{t("oioiAccount.refreshStatusTip")}</span>
                          </button>
                        ) : null}
                      </div>
                    </div>
                  )}
                </div>

                {/* Card Footer: 7-Day Weekly Reset Countdown / Expiration + Renew/Upgrade Button */}
                {hasSub ? (
                  <div className="mt-4 flex shrink-0 flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="min-w-0 flex-1">
                      {resolved ? (
                        resolved.hasWeeklyLimit && countdownNode ? (
                          resetDateText ? (
                            <HoverTip
                              content={`${t("oioiAccount.nextResetPrefix")}${resetDateText}`}
                            >
                              {countdownNode}
                            </HoverTip>
                          ) : (
                            countdownNode
                          )
                        ) : endDateText ? (
                          <div className="inline-flex max-w-full items-center gap-1.5 truncate text-[12px] text-zinc-400 dark:text-zinc-400">
                            <span>{t("oioiAccount.expiresAtPrefix")}</span>
                            <span className="font-mono font-medium text-zinc-600 tabular-nums dark:text-zinc-300">
                              {endDateText}
                            </span>
                          </div>
                        ) : null
                      ) : null}
                    </div>

                    <button
                      type="button"
                      onClick={() => setTopUpOpen(true)}
                      className={PRIMARY_PILL_CLASS}
                    >
                      <Crown
                        className="h-3.5 w-3.5 text-amber-300 dark:text-amber-500"
                        strokeWidth={2}
                      />
                      <span>
                        {IS_AGENT_EDITION
                          ? t("oioiAccount.redeemCodeButton")
                          : t("oioiAccount.renewOrUpgrade")}
                      </span>
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })()}

          {/* Right Column (5 cols): Runtime Config & Launch Client */}
          <div className="flex flex-col gap-4 lg:col-span-5">
            {/* Top-Right Card: Runtime Config (Route Group & Default Model) */}
            <div
              className={cn(
                BENTO_CARD_CLASS,
                "flex flex-1 flex-col justify-between",
              )}
            >
              <div className="mb-3.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="h-1.5 w-1.5 rounded-full bg-zinc-900 dark:bg-white" />
                  <span className="text-[13px] font-semibold text-zinc-900 dark:text-white">
                    {t("oioiAccount.runtimeConfigTitle")}
                  </span>
                </div>
                <span className="font-mono text-[11px] text-zinc-400 dark:text-zinc-500">
                  {t("oioiAccount.runtimeConfigHint")}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="min-w-0">
                  <label
                    title={t("oioiAccount.routeGroupLabel")}
                    className="mb-1.5 block truncate text-[12px] font-medium text-zinc-500 dark:text-zinc-400"
                  >
                    {t("oioiAccount.routeGroupShort")}
                  </label>
                  <Select
                    value={bootstrap.account.currentGroup}
                    onValueChange={(value) => void handleSwitchGroup(value)}
                    disabled={switchingGroup || groupList.length === 0}
                  >
                    <SelectTrigger className="h-10 w-full rounded-xl border-zinc-200/90 bg-white px-3 font-mono text-[13px] text-zinc-800 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all hover:border-zinc-300 dark:border-white/[0.12] dark:bg-[#141414] dark:text-white dark:shadow-none">
                      <SelectValue
                        placeholder={t("oioiAccount.routeGroupPlaceholder")}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {groupList.map((group) => (
                        <SelectItem
                          key={group.id}
                          value={group.id}
                          className="font-mono text-xs"
                        >
                          {group.label}
                          {group.ratio ? ` · ${group.ratio}x` : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="min-w-0">
                  <label
                    title={t("oioiAccount.modelConfigLabel")}
                    className="mb-1.5 block truncate text-[12px] font-medium text-zinc-500 dark:text-zinc-400"
                  >
                    {t("oioiAccount.modelConfigShort")}
                  </label>
                  <button
                    type="button"
                    onClick={() => setModelConfigOpen(true)}
                    className="flex h-10 w-full items-center justify-between gap-2 rounded-xl border border-zinc-200/90 bg-white px-3 text-left text-zinc-800 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all hover:border-zinc-300 dark:border-white/[0.12] dark:bg-[#141414] dark:text-white dark:shadow-none dark:hover:border-white/25"
                  >
                    <span className="min-w-0 truncate font-mono text-[13px]">
                      {effectiveCurrentModel ||
                        t("oioiAccount.defaultModelPlaceholder")}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      <span className="rounded-md bg-zinc-100 px-1.5 py-0.5 text-[11px] font-medium text-zinc-600 dark:bg-white/[0.08] dark:text-zinc-300">
                        {configuredCatalogCount > 0
                          ? t("oioiAccount.modelConfigCount", {
                              count: configuredCatalogCount,
                            })
                          : t("oioiAccount.modelConfigDefaultBadge")}
                      </span>
                      <SlidersHorizontal
                        className="h-3.5 w-3.5 text-zinc-400 dark:text-zinc-500"
                        strokeWidth={2}
                      />
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {/* Bottom-Right Card: Launch Codex Client */}
            <div
              className={cn(
                BENTO_CARD_CLASS,
                "flex flex-1 flex-col justify-between",
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="m-0 truncate text-[14px] font-semibold text-zinc-900 dark:text-white">
                    {t("oioiAccount.launchCodexClientTip")}
                  </h2>
                  <p
                    title={t("oioiAccount.launchCodexClientDesc")}
                    className="mt-1 truncate text-[12.5px] text-zinc-500 dark:text-zinc-400"
                  >
                    {t("oioiAccount.launchCodexClientDesc")}
                  </p>
                </div>
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-200/80 bg-white text-zinc-700 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-white/10 dark:bg-[#141414] dark:text-zinc-300">
                  <Terminal className="h-4 w-4" strokeWidth={2} />
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl border border-zinc-200/80 bg-white/80 px-3 py-2 dark:border-white/[0.08] dark:bg-[#141414]/80">
                <div className="flex min-w-0 items-center gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[12px] font-medium text-zinc-700 dark:text-zinc-200">
                      {t("oioiAccount.zhLaunchLabel")}
                    </span>
                    <Badge
                      variant="outline"
                      className="h-4 shrink-0 rounded-full border-zinc-200/80 bg-zinc-100/80 px-1.5 text-[10px] font-normal text-zinc-600 dark:border-white/15 dark:bg-white/[0.06] dark:text-zinc-300"
                    >
                      {t("oioiAccount.zhLaunchExperimentalBadge")}
                    </Badge>
                    <HoverTip content={t("oioiAccount.zhLaunchTooltip")}>
                      <button
                        type="button"
                        aria-label={t("oioiAccount.zhLaunchTooltip")}
                        className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-zinc-400 transition-colors hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-200"
                      >
                        <HelpCircle className="h-3.5 w-3.5" strokeWidth={2} />
                      </button>
                    </HoverTip>
                  </div>
                  {isDesktopZhLocked ? (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => setDesktopZhUnlockOpen(true)}
                      disabled={launchingApp}
                      className="h-7 shrink-0 gap-1 rounded-full bg-zinc-900 px-2.5 text-[11.5px] font-medium text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
                    >
                      <Lock className="h-3 w-3" strokeWidth={2.2} />
                      <span>
                        {t("oioiAccount.zhLaunchUnlockButton", {
                          price: compactZhUnlockPrice,
                        })}
                      </span>
                    </Button>
                  ) : (
                    <Switch
                      size="sm"
                      checked={zhLaunchEnabled}
                      disabled={savingZhLaunch || launchingApp}
                      onCheckedChange={(checked) =>
                        void handleToggleZhLaunch(checked)
                      }
                      aria-label={t("oioiAccount.zhLaunchLabel")}
                    />
                  )}
                </div>

                <div className="flex min-w-0 items-center gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[12px] font-medium text-zinc-700 dark:text-zinc-200">
                      {t("oioiAccount.imageSkillLabel")}
                    </span>
                    <HoverTip content={t("oioiAccount.imageSkillTooltip")}>
                      <button
                        type="button"
                        aria-label={t("oioiAccount.imageSkillTooltip")}
                        className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-zinc-400 transition-colors hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-200"
                      >
                        <HelpCircle className="h-3.5 w-3.5" strokeWidth={2} />
                      </button>
                    </HoverTip>
                  </div>
                  <Switch
                    size="sm"
                    checked={imageSkillEnabled}
                    disabled={savingImageSkill || launchingApp}
                    onCheckedChange={(checked) =>
                      void handleToggleImageSkill(checked)
                    }
                    aria-label={t("oioiAccount.imageSkillLabel")}
                  />
                </div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setEnvCheckOpen(true)}
                  className="inline-flex h-10 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-zinc-200/90 bg-white px-3 text-[13px] font-medium text-zinc-800 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all duration-150 hover:border-zinc-300 hover:bg-zinc-50 active:scale-[0.98] dark:border-white/[0.12] dark:bg-[#141414] dark:text-white dark:shadow-none dark:hover:bg-white/[0.08]"
                >
                  <Activity
                    className="h-4 w-4 shrink-0 text-zinc-600 dark:text-zinc-300"
                    strokeWidth={2}
                  />
                  <span>{t("oioiAccount.envCheckAction")}</span>
                </button>

                <HoverTip content={t("oioiAccount.launchCodexClientTip")}>
                  <button
                    type="button"
                    onClick={() => void handleOpenDesktopApp()}
                    disabled={launchingApp || syncing}
                    className="inline-flex h-10 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-zinc-950 px-3 text-[13px] font-medium text-white shadow-sm transition-all duration-150 hover:bg-zinc-800 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
                  >
                    <Play className="h-3.5 w-3.5 shrink-0 fill-current" />
                    <span>
                      {launchingApp
                        ? t("oioiAccount.launchingApp")
                        : t("oioiAccount.launchNow")}
                    </span>
                  </button>
                </HoverTip>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="px-5 py-5 text-xs text-zinc-500 dark:text-zinc-400 sm:px-6">
          {syncing
            ? t("oioiAccount.provisioning")
            : t("oioiAccount.notSyncedHint")}
        </div>
      )}

      {IS_AGENT_EDITION ? (
        <OiOiRedeemDialog
          open={topUpOpen}
          onOpenChange={setTopUpOpen}
          subscription={bootstrap?.subscription}
          onSubscriptionUpdated={handleSubscriptionUpdated}
        />
      ) : (
        <OiOiTopUpDialog
          open={topUpOpen}
          onOpenChange={setTopUpOpen}
          subscription={bootstrap?.subscription}
          onSubscriptionUpdated={handleSubscriptionUpdated}
          onOpenInvoiceTicket={
            onOpenTickets
              ? () => {
                  setTopUpOpen(false);
                  onOpenTickets("billing");
                }
              : undefined
          }
        />
      )}

      <OiOiEnvCheckDialog
        open={envCheckOpen}
        onOpenChange={setEnvCheckOpen}
        authenticated={true}
        onResyncConfig={() => loadBootstrap(false)}
        onOpenTopUp={() => setTopUpOpen(true)}
      />

      <OiOiModelConfigDialog
        open={modelConfigOpen}
        onOpenChange={setModelConfigOpen}
        currentGroup={bootstrap?.account.currentGroup ?? ""}
        currentModel={effectiveCurrentModel}
        bootstrapDefaultModel={bootstrap?.defaultModel ?? ""}
        bootstrapModels={bootstrap?.models ?? []}
        managedCatalogEntries={managedCatalogEntries}
        managedBaseUrl={managedBaseUrl ?? bootstrap?.baseUrl}
        appMode={codexAppMode}
        onSaved={(res) => {
          setBootstrap((prev) =>
            prev ? { ...prev, currentModel: res.currentModel } : prev,
          );
          onProvidersMutated?.();
        }}
      />

      <OiOiDesktopZhUnlockDialog
        open={desktopZhUnlockOpen}
        onOpenChange={setDesktopZhUnlockOpen}
        entitlement={desktopZhEntitlement}
        onUnlocked={handleDesktopZhUnlocked}
      />

      <ConfirmDialog
        isOpen={Boolean(restartConfirmApp)}
        variant="info"
        pending={launchingApp}
        title={t("oioiAccount.launchAppRestartTitle", {
          app: restartConfirmApp ?? "ChatGPT",
        })}
        message={t("oioiAccount.launchAppRestartMessage", {
          app: restartConfirmApp ?? "ChatGPT",
        })}
        confirmText={t("oioiAccount.launchAppRestartConfirm")}
        onConfirm={() => {
          void handleOpenDesktopApp(true);
        }}
        onCancel={() => {
          if (!launchingApp) {
            setRestartConfirmApp(null);
          }
        }}
      />
    </section>
  );
}
