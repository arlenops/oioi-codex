import { createPortal } from "react-dom";
import { badgeVariants } from "@/components/ui/badge";
import { HoverTip } from "@/components/ui/hover-tip";
import { cn } from "@/lib/utils";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import type { Provider } from "@/types";
import type { AppMode, StartupAttachFailure } from "@/types/proxy";
import { settingsApi } from "@/lib/api";
import { providersApi } from "@/lib/api/providers";
import { proxyApi } from "@/lib/api/proxy";
import { useSettingsQuery } from "@/lib/query";
import {
  proxyKeys,
  useAdoptCodexStackCatalog,
  useAppMode,
  useProxyStack,
  useProxyStatusQuery,
  useSetProxyStackMember,
} from "@/lib/query/proxy";
import {
  useAddToFailoverQueue,
  useAutoFailoverEnabled,
  useFailoverQueue,
  useRemoveFromFailoverQueue,
  useSetAutoFailoverEnabled,
} from "@/lib/query/failover";
import { useModeActions } from "@/hooks/useModeActions";
import { getRoutingReason } from "@/utils/routingReason";
import {
  CODEX_OFFICIAL_PROVIDER_ID,
  isOfficialAccount,
} from "@/utils/providerCapabilities";
import { routeSwitchNotification } from "@/utils/routeSwitchNotification";
import { extractErrorMessage } from "@/utils/errorUtils";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ProviderList } from "@/components/providers/ProviderList";
import { CodexStaleClientsNotice } from "@/components/providers/CodexStaleClientsNotice";
import {
  blockedFromRouting,
  queueMoveSortUpdates,
} from "@/components/providers/presentation";
import { APP_DISPLAY_NAME } from "@/components/shell/AppGlyph";
import { ModeTabs, MODE_TONE } from "./ModeTabs";
import { ModeDialog, type ModeDialogState } from "./ModeDialog";
import {
  sameStackSubagent,
  stackSubagentSettings,
  stackSubagentValue,
  type StackSubagentValue,
} from "./StackSubagentFields";
import { RouteSettingsSheet } from "./RouteSettingsSheet";
import { StackSettingsSheet } from "./StackSettingsSheet";
import { useCodexPauseOfficialLogin } from "./CodexPauseOfficialLogin";
import { useDesktopConfigMessages } from "./useDesktopConfigMessages";
import {
  filterAndOrderFixedCodexModes,
  OIOI_MANAGED_PROVIDER_ID,
  resolveCodexModeDisplay,
} from "../codexModeDisplay";
import { syncCodexImageCapabilityForProvider } from "@/components/oioi/imageCapabilitySync";
import { type AppIdWith, appHas } from "@/config/appSpecs";

type ListCallbacks = Pick<
  React.ComponentProps<typeof ProviderList>,
  | "onEdit"
  | "onDelete"
  | "onDuplicate"
  | "onConfigureUsage"
  | "onOpenWebsite"
  | "onOpenTerminal"
  | "onCreate"
  | "searchOpen"
  | "onSearchOpenChange"
>;

interface SwitchModePanelProps extends ListCallbacks {
  app: AppIdWith<"routeMode">;
  statusSlot?: HTMLDivElement | null;
  modeTabsSlot?: HTMLDivElement | null;
  preferInlineModeTabs?: boolean;
  topSlot?: React.ReactNode;
  oioiVisual?: boolean;
  showModeTabs?: boolean;
  searchTerm?: string;
  onSearchTermChange?: (term: string) => void;
  hideInternalSearchField?: boolean;
  mirrorPlaceholderCard?: React.ReactNode;
  providers: Record<string, Provider>;
  currentProviderId: string;
  isLoading: boolean;
  scrollRef?: RefObject<HTMLDivElement>;
  onSwitch: (
    provider: Provider,
    options?: { acknowledgedRouting?: boolean },
  ) => unknown;
  onOpenRoutingSettings: () => void;
  startupFailure?: StartupAttachFailure;
  onDismissStartupFailure?: () => void;
  /** 托盘里点了直连下需要路由的那家：到这页后弹同一个「需要路由」对话框 */
  needsRouteRequest?: { providerId: string; nonce: number };
  onNeedsRouteHandled?: () => void;
  /** 正在看的那格变了：新增 / 编辑供应商按它选表单布局。需要是稳定的回调 */
  onViewChange?: (app: AppIdWith<"routeMode">, view: AppMode) => void;
}

/** Gemini CLI、Grok Build、Claude Desktop 与 OiOi 视图没有聚合模式：仅保留直连与路由两格。 */
const modesFor = (
  app: AppIdWith<"routeMode">,
  oioiVisual: boolean,
): AppMode[] =>
  !oioiVisual && appHas(app, "stack")
    ? ["direct", "route", "stack"]
    : ["direct", "route"];

/**
 * 切换式应用的供应商页（v7 S1–S3）：模式行 → 通知槽 → 按查看的模式分区的列表。
 * tab 只负责查看；要生效必须点写明后果的按钮（确认框），回到直连也一样。
 */
export function SwitchModePanel({
  statusSlot,
  modeTabsSlot,
  preferInlineModeTabs = false,
  topSlot,
  oioiVisual = false,
  showModeTabs = true,
  searchTerm,
  onSearchTermChange,
  hideInternalSearchField = false,
  mirrorPlaceholderCard,
  app,
  providers,
  currentProviderId,
  isLoading,
  scrollRef,
  onSwitch,
  onOpenRoutingSettings,
  startupFailure,
  onDismissStartupFailure,
  needsRouteRequest,
  onNeedsRouteHandled,
  onViewChange,
  ...listCallbacks
}: SwitchModePanelProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const appName = APP_DISPLAY_NAME[app];
  const modes = modesFor(app, oioiVisual);

  const { data: modeView } = useAppMode(app);
  const isHiddenStackActive = oioiVisual && modeView?.mode === "stack";
  const active: AppMode = isHiddenStackActive
    ? "route"
    : modeView && modes.includes(modeView.mode)
      ? modeView.mode
      : "direct";
  const directId = modeView?.directProviderId ?? null;
  const routeId = modeView?.routeProviderId ?? null;

  const providerList = useMemo(() => Object.values(providers), [providers]);
  const eligibleIds = useMemo(
    () =>
      providerList
        .filter((provider) => !blockedFromRouting(app, provider))
        .map((provider) => provider.id),
    [app, providerList],
  );
  const oioiDefaultRouteId = useMemo(() => {
    const managed = providers[OIOI_MANAGED_PROVIDER_ID];
    if (managed && !blockedFromRouting(app, managed)) {
      return OIOI_MANAGED_PROVIDER_ID;
    }
    const firstNonOfficial = eligibleIds.find((id) => {
      const candidate = providers[id];
      return Boolean(candidate && !isOfficialAccount(app, candidate));
    });
    return firstNonOfficial ?? eligibleIds[0] ?? null;
  }, [app, eligibleIds, providers]);
  const resolveOiOiRoutePick = (candidate: string | null): string | null => {
    if (oioiVisual && app === "codex") {
      const existing = candidate ? providers[candidate] : undefined;
      if (!existing || isOfficialAccount(app, existing)) {
        return oioiDefaultRouteId ?? candidate;
      }
    }
    return candidate;
  };
  const dialogProviders = useMemo(
    () =>
      oioiVisual && app === "codex"
        ? filterAndOrderFixedCodexModes(providerList)
        : providerList,
    [app, oioiVisual, providerList],
  );

  const isOfficialRouteActive = Boolean(
    oioiVisual &&
      app === "codex" &&
      (modeView?.mode === "route" || modeView?.mode === "stack") &&
      routeId &&
      (routeId === CODEX_OFFICIAL_PROVIDER_ID ||
        Boolean(
          providers[routeId] && isOfficialAccount(app, providers[routeId]),
        )),
  );

  const downgradedStackKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isHiddenStackActive || isOfficialRouteActive) return;
    const downgradeRoute = resolveOiOiRoutePick(routeId);
    const key = `${app}:${downgradeRoute ?? ""}`;
    if (downgradedStackKeyRef.current === key) return;
    downgradedStackKeyRef.current = key;

    void proxyApi
      .setProxyTakeoverForApp(app, true, false, downgradeRoute)
      .then(async () => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: proxyKeys.status }),
          queryClient.invalidateQueries({ queryKey: proxyKeys.takeoverStatus }),
          queryClient.invalidateQueries({ queryKey: ["providers", app] }),
        ]);
        providersApi.updateTrayMenu().catch(() => undefined);
      })
      .catch((error) => {
        downgradedStackKeyRef.current = null;
        console.error(
          "[SwitchModePanel] Failed to downgrade hidden stack mode:",
          error,
        );
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    app,
    isHiddenStackActive,
    isOfficialRouteActive,
    oioiDefaultRouteId,
    oioiVisual,
    queryClient,
    routeId,
  ]);

  const healedOfficialRouteKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isOfficialRouteActive || !routeId) return;
    const key = `${app}:${routeId}`;
    if (healedOfficialRouteKeyRef.current === key) return;
    healedOfficialRouteKeyRef.current = key;

    void (async () => {
      try {
        await proxyApi.setProxyTakeoverForApp(app, false);
        if (directId !== routeId) {
          await providersApi.switch(routeId, app);
        }
        await syncCodexImageCapabilityForProvider({ id: routeId }).catch(
          () => null,
        );
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: proxyKeys.status }),
          queryClient.invalidateQueries({ queryKey: proxyKeys.takeoverStatus }),
          queryClient.invalidateQueries({ queryKey: ["providers", app] }),
          queryClient.invalidateQueries({ queryKey: ["skills"] }),
          queryClient.invalidateQueries({ queryKey: ["mcp"] }),
        ]);
        providersApi.updateTrayMenu().catch(() => undefined);
      } catch (error) {
        healedOfficialRouteKeyRef.current = null;
        console.error(
          "[SwitchModePanel] Failed to heal official provider stuck in route mode:",
          error,
        );
      }
    })();
  }, [app, directId, isOfficialRouteActive, queryClient, routeId]);

  // 离开页面再回来、或生效的模式变了，一律落在生效的那格（「查看中」不持久化）
  const [view, setView] = useState<AppMode>(active);
  const [searchSlot, setSearchSlot] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    setView(active);
  }, [app, active]);
  useEffect(() => {
    onViewChange?.(app, view);
  }, [app, view, onViewChange]);

  const { data: proxyStatus } = useProxyStatusQuery();
  const serviceRunning = proxyStatus?.running ?? false;
  const { data: settings } = useSettingsQuery();
  const pauseOfficialLogin = useCodexPauseOfficialLogin();
  // Claude Desktop 没有故障转移和路由设置（没有 proxy_config 行）
  const hasFailover = appHas(app, "localProxy");
  const { data: failoverOn = false } = useAutoFailoverEnabled(app, hasFailover);
  const { data: queue } = useFailoverQueue(app, hasFailover);
  const setFailover = useSetAutoFailoverEnabled();
  const addToQueue = useAddToFailoverQueue();
  const removeFromQueue = useRemoveFromFailoverQueue();
  const { data: stack } = useProxyStack(app, appHas(app, "stack"));
  const setStackMember = useSetProxyStackMember();
  const adoptCatalog = useAdoptCodexStackCatalog();
  const modeActions = useModeActions(app);
  const autoStartServiceRef = useRef(false);
  useEffect(() => {
    if (serviceRunning || active === "direct") {
      autoStartServiceRef.current = false;
      return;
    }
    if (
      !oioiVisual ||
      app !== "codex" ||
      proxyStatus === undefined ||
      modeActions.pending ||
      autoStartServiceRef.current
    ) {
      return;
    }
    autoStartServiceRef.current = true;
    void proxyApi
      .startProxyServer()
      .then(() => queryClient.invalidateQueries({ queryKey: proxyKeys.status }))
      .catch((error) => {
        toast.error(
          t("proxy.server.startFailed", {
            detail: extractErrorMessage(error) || t("common.unknown"),
          }),
        );
      });
  }, [
    active,
    app,
    modeActions.pending,
    oioiVisual,
    proxyStatus,
    queryClient,
    serviceRunning,
    t,
  ]);
  const desktopMessages = useDesktopConfigMessages(app === "claude-desktop");

  const [dialog, setDialog] = useState<ModeDialogState | null>(null);
  const [routeSettingsOpen, setRouteSettingsOpen] = useState(false);
  const [stackSettingsOpen, setStackSettingsOpen] = useState(false);
  const [confirmFailover, setConfirmFailover] = useState(false);
  // 关掉的是哪一份提示（后端的 staleRevision）：目录或登录又变了就是新的一份，重新显示。
  const [staleDismissed, setStaleDismissed] = useState<string | null>(null);
  useEffect(() => {
    setStaleDismissed(null);
  }, [app, active, directId, routeId, stack?.staleClients?.auth]);
  const staleRevision = stack?.staleRevision ?? "";

  // 供应商还没加载完时先等着，到了再弹
  useEffect(() => {
    if (!needsRouteRequest) return;
    const provider = providers[needsRouteRequest.providerId];
    if (!provider) return;
    setDialog({
      kind: "needsRoute",
      providerId: provider.id,
      reason: getRoutingReason(app, provider, t) ?? "",
    });
    onNeedsRouteHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsRouteRequest?.nonce, providers]);

  const nameOf = (id: string | null) => {
    const target = id ? providers[id] : undefined;
    if (!target) return t("mode.noProvider");
    if (oioiVisual && app === "codex") {
      return resolveCodexModeDisplay(target, t).displayName;
    }
    return target.name || t("mode.noProvider");
  };

  const stackMembers = useMemo(() => {
    const members = new Map<string, number>();
    for (const member of stack?.members ?? []) {
      members.set(member.providerId, member.modelIds.length);
    }
    return members;
  }, [stack?.members]);

  const queueIds = useMemo(
    () => (queue ?? []).map((item) => item.providerId),
    [queue],
  );

  const exitOiOiRouteDirectly = async (provider?: Provider) => {
    if (modeActions.pending) return;
    try {
      await modeActions.exitToDirect({
        directProviderId: directId,
        useProviderId: provider?.id,
        providerName: nameOf(provider?.id ?? directId),
      });
    } catch (error) {
      toast.error(
        t("mode.toast.failed", {
          detail: extractErrorMessage(error) || t("common.unknown"),
        }),
      );
    }
  };

  const exitAndUse = (provider: Provider) => {
    if (oioiVisual && app === "codex") {
      void exitOiOiRouteDirectly(provider);
      return;
    }
    setDialog({ kind: "exit", useProviderId: provider.id });
  };

  const queueMove = async (provider: Provider, delta: -1 | 1) => {
    const updates = queueMoveSortUpdates(
      queue ?? [],
      providers,
      provider.id,
      delta,
    );
    if (!updates) return;
    const target = updates.findIndex((update) => update.id === provider.id);
    try {
      await providersApi.updateSortOrder(updates, app);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["failoverQueue", app] }),
        queryClient.invalidateQueries({ queryKey: ["providers", app] }),
      ]);
      toast.success(
        t("mode.queueMoved", { name: provider.name, position: target + 1 }),
      );
    } catch (error) {
      toast.error(extractErrorMessage(error) || t("provider.sortUpdateFailed"));
    }
  };

  const rememberDefault = async (provider: Provider) => {
    try {
      const result = await proxyApi.setProxyRoute(app, provider.id);
      await queryClient.invalidateQueries({ queryKey: ["providers", app] });
      toast.success(routeSwitchNotification(result, app, provider.name, t), {
        closeButton: true,
      });
    } catch (error) {
      toast.error(
        t("mode.toast.failed", {
          detail: extractErrorMessage(error) || t("common.unknown"),
        }),
      );
    }
  };

  const switchMode = {
    active,
    view,
    directId,
    routeId,
    failoverOn,
    queue: queueIds,
    stackMembers,
    serviceRunning,
    officialExitsRoute: Boolean(oioiVisual && app === "codex"),
    routingReason: (provider: Provider) =>
      getRoutingReason(app, provider, t) ?? "",
    actions: {
      switchDirect: (provider: Provider) => void onSwitch(provider),
      needsRouteDialog: (provider: Provider) =>
        setDialog({
          kind: "needsRoute",
          providerId: provider.id,
          reason: getRoutingReason(app, provider, t) ?? "",
        }),
      exitAndUse,
      routeTo: (provider: Provider) => {
        if (oioiVisual && app === "codex" && isOfficialAccount(app, provider)) {
          void exitOiOiRouteDirectly(provider);
          return;
        }
        void onSwitch(provider);
      },
      queueAdd: (provider: Provider) =>
        addToQueue.mutate({ appType: app, providerId: provider.id }),
      queueRemove: (provider: Provider) =>
        removeFromQueue.mutate({ appType: app, providerId: provider.id }),
      queueMove: (provider: Provider, delta: -1 | 1) =>
        void queueMove(provider, delta),
      stackAdd: (provider: Provider) => {
        setStackMember.mutate({
          appType: app,
          providerId: provider.id,
          enabled: true,
        });
      },
      stackRemove: (provider: Provider) => {
        setStackMember.mutate({
          appType: app,
          providerId: provider.id,
          enabled: false,
        });
      },
      // 聚合生效时换默认当场生效（同切换供应商）；没生效时只记下选择，切换时的确认框预选它
      stackSetDefault: (provider: Provider) =>
        active === "stack"
          ? void onSwitch(provider)
          : void rememberDefault(provider),
    },
  };

  // 页头始终显示实际生效的连接，不跟随正在浏览的模式页签。
  const routeTarget = failoverOn ? t("mode.status.byQueue") : nameOf(routeId);
  const otherMembers = (stack?.members ?? []).filter(
    (member) => member.providerId !== routeId,
  );
  const otherModels = otherMembers.reduce(
    (sum, member) => sum + member.modelIds.length,
    0,
  );
  const status =
    active === "direct"
      ? { lead: t("mode.status.directLead"), value: nameOf(directId) }
      : active === "route"
        ? {
            lead: t("mode.status.routeLead"),
            value: routeTarget,
          }
        : {
            lead: t("mode.status.stackLead"),
            value: t("mode.status.stackValue", {
              name: nameOf(routeId),
              count: otherMembers.length,
              models: otherModels,
            }),
          };

  const handleFailoverChange = (enabled: boolean) => {
    if (enabled && !settings?.failoverConfirmed) {
      setConfirmFailover(true);
      return;
    }
    setFailover.mutate({ appType: app, enabled });
  };

  const confirmFailoverOn = async () => {
    setConfirmFailover(false);
    try {
      const current = await settingsApi.get();
      await settingsApi.save({
        ...current,
        failoverConfirmed: true,
      });
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
    } catch (error) {
      console.error(
        "[SwitchModePanel] Failed to save failover confirmation",
        error,
      );
    }
    setFailover.mutate({ appType: app, enabled: true });
  };

  const enterMode = async (
    target: Exclude<AppMode, "direct">,
    pick: string,
    subagent?: StackSubagentValue,
  ) => {
    // 框里改了子代理设置就先存（聚合还没生效时后端只存不写），进入聚合时随契约一起写进去
    if (
      subagent &&
      !sameStackSubagent(subagent, stackSubagentValue(settings))
    ) {
      const current = await settingsApi.get();
      await settingsApi.save({
        ...current,
        ...stackSubagentSettings(subagent),
      });
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
    }
    const routeName =
      oioiVisual && app === "codex" ? nameOf(pick) : providers[pick]?.name;
    await modeActions.enter(target, pick, routeName);
  };

  const enterOiOiRouteDirectly = async () => {
    if (modeActions.pending) return;
    const pick = oioiDefaultRouteId;
    if (!pick) {
      toast.error(t("mode.toast.failed", { detail: t("mode.noProvider") }));
      return;
    }
    try {
      await enterMode("route", pick);
    } catch (error) {
      toast.error(
        t("mode.toast.failed", {
          detail: extractErrorMessage(error) || t("common.unknown"),
        }),
      );
    }
  };

  const startService = async () => {
    try {
      await proxyApi.startProxyServer();
      await queryClient.invalidateQueries({ queryKey: proxyKeys.status });
    } catch (error) {
      toast.error(
        t("proxy.server.startFailed", {
          detail: extractErrorMessage(error) || t("common.unknown"),
        }),
      );
    }
  };

  const notices: React.ReactNode[] = [];
  if (
    !(oioiVisual && app === "codex") &&
    active !== "direct" &&
    proxyStatus !== undefined &&
    !serviceRunning
  ) {
    notices.push(
      <Notice
        key="broken"
        tone="warning"
        title={t("mode.notice.serviceDown", {
          app: appName,
          mode: t(`mode.names.${active}`),
        })}
        actions={
          <>
            <Button
              variant="neutral"
              size="compact"
              onClick={() => void startService()}
            >
              {t("mode.notice.startService")}
            </Button>
            <Button
              variant="neutral"
              size="compact"
              onClick={() => setDialog({ kind: "exit" })}
            >
              {t("mode.notice.backToDirect")}
            </Button>
          </>
        }
      />,
    );
  }
  if (desktopMessages.length > 0) {
    notices.push(
      <Notice
        key="desktopConfig"
        tone="warning"
        title={t("claudeDesktop.statusTitle")}
      >
        {desktopMessages.map((message) => (
          <span key={message} className="block">
            {message}
          </span>
        ))}
      </Notice>,
    );
  }
  if (startupFailure) {
    const failureMode = !oioiVisual && startupFailure.stack ? "stack" : "route";
    notices.push(
      <Notice
        key="startup"
        tone="warning"
        title={t("mode.notice.attachFailed", {
          app: appName,
          mode: t(`mode.names.${failureMode}`),
        })}
        onDismiss={onDismissStartupFailure}
        dismissLabel={t("common.close")}
        actions={
          <Button
            variant="neutral"
            size="compact"
            onClick={() => {
              const retryRoute = resolveOiOiRoutePick(routeId);
              void modeActions
                .enter(failureMode, retryRoute, nameOf(retryRoute))
                .then(() => onDismissStartupFailure?.())
                .catch((error) =>
                  toast.error(
                    t("mode.toast.failed", {
                      detail: extractErrorMessage(error) || t("common.unknown"),
                    }),
                  ),
                );
            }}
          >
            {t("common.retry")}
          </Button>
        }
      >
        {startupFailure.error}
      </Notice>,
    );
  }
  if (view === "stack" && active === "stack" && stack?.notice) {
    notices.push(
      <Notice
        key="stackNotice"
        tone="warning"
        title={t(`provider.${stack.notice}`)}
        actions={
          stack.notice === "routeOwnsCatalog" ? (
            <Button
              variant="neutral"
              size="compact"
              disabled={adoptCatalog.isPending}
              onClick={() => adoptCatalog.mutate()}
            >
              {t("provider.adoptCatalog")}
            </Button>
          ) : undefined
        }
      >
        {stack.noticeReasons?.length
          ? stack.noticeReasons.map((reason) => (
              <div key={reason}>
                {t(`provider.officialModelsReason.${reason}`)}
              </div>
            ))
          : undefined}
      </Notice>,
    );
  }
  if (
    app === "codex" &&
    !oioiVisual &&
    stack?.staleClients &&
    (stack.staleClients.daemon || stack.staleClients.others) &&
    staleDismissed !== staleRevision
  ) {
    notices.push(
      <CodexStaleClientsNotice
        key="stale"
        staleClients={stack.staleClients}
        onDismiss={() => setStaleDismissed(staleRevision)}
      />,
    );
  }
  // 暂停使用官方登录只在路由 / 聚合下生效；开着就一直提示，免得额度恢复后忘了关
  if (app === "codex" && active !== "direct" && pauseOfficialLogin.paused) {
    notices.push(
      <Notice
        key="officialLoginPaused"
        tone="warning"
        title={t("mode.notice.officialLoginPaused")}
        actions={
          <Button
            variant="neutral"
            size="compact"
            disabled={pauseOfficialLogin.saving}
            onClick={() => void pauseOfficialLogin.setPaused(false)}
          >
            {t("mode.notice.resumeOfficialLogin")}
          </Button>
        }
      >
        {t("mode.notice.officialLoginPausedBody")}
      </Notice>,
    );
  }
  if (view !== active) {
    const cta =
      view === "route"
        ? t("mode.activate.route")
        : view === "stack"
          ? t("mode.activate.stack")
          : t("mode.activate.direct");
    notices.push(
      <Notice
        key="activate"
        tone="neutral"
        title={t("mode.activate.viewing", {
          view: t(`mode.names.${view}`),
          app: appName,
          active: t(`mode.names.${active}`),
        })}
        actions={
          <Button
            variant={view}
            size="regular"
            disabled={modeActions.pending}
            onClick={() => {
              if (view === "direct") {
                if (oioiVisual && app === "codex") {
                  void exitOiOiRouteDirectly();
                } else {
                  setDialog({ kind: "exit" });
                }
              } else if (oioiVisual && app === "codex" && view === "route") {
                void enterOiOiRouteDirectly();
              } else {
                setDialog({ kind: "enter", target: view });
              }
            }}
          >
            {cta}
          </Button>
        }
      />,
    );
  }

  const isStatusConnected =
    active === "direct"
      ? Boolean(directId && providers[directId])
      : serviceRunning &&
        modeView?.attached &&
        Boolean(routeId && providers[routeId]);
  const showTabs = showModeTabs || active !== "direct";
  const canPortalInline = Boolean(oioiVisual && modeTabsSlot);
  const showInlineTabs = showTabs && canPortalInline;
  const showBarTabs =
    showTabs && !canPortalInline && (!oioiVisual || !preferInlineModeTabs);

  const renderModeTabs = (inline: boolean) => (
    <ModeTabs
      key={inline ? "inline" : "bar"}
      inline={inline}
      modes={modes}
      active={active}
      view={view}
      onView={setView}
      failover={
        hasFailover && view === "route" && active === "route"
          ? {
              enabled: failoverOn,
              disabled: setFailover.isPending,
              onChange: handleFailoverChange,
            }
          : undefined
      }
      onOpenRouteSettings={
        hasFailover && view === "route" && active === "route"
          ? () => setRouteSettingsOpen(true)
          : undefined
      }
      onOpenStackSettings={
        app === "codex" && view === "stack" && active === "stack"
          ? () => setStackSettingsOpen(true)
          : undefined
      }
      searchSlotRef={
        inline || hideInternalSearchField ? undefined : setSearchSlot
      }
    />
  );

  return (
    <>
      {showInlineTabs &&
        modeTabsSlot &&
        createPortal(renderModeTabs(true), modeTabsSlot)}
      {statusSlot &&
        createPortal(
          <HoverTip content={`${status.lead} ${status.value}`}>
            {oioiVisual ? (
              <span
                tabIndex={0}
                aria-label={`${status.lead} ${status.value}`}
                className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-black/[0.06] bg-white/65 px-3 py-1 text-xs font-medium text-[#515154] shadow-2xs backdrop-blur-md dark:border-white/[0.1] dark:bg-white/[0.07] dark:text-[#d2d2d7]"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "h-2 w-2 shrink-0 rounded-full",
                    isStatusConnected
                      ? active === "direct"
                        ? "bg-emerald-500"
                        : MODE_TONE[active].dot
                      : "bg-fg-3",
                  )}
                />
                <span className="shrink-0">{t(`mode.names.${active}`)}</span>
                <span aria-hidden="true" className="opacity-40">
                  ·
                </span>
                <span className="min-w-0 truncate font-mono text-[#0d0d0d] dark:text-white">
                  {active === "stack" ? nameOf(routeId) : status.value}
                </span>
              </span>
            ) : (
              <span
                tabIndex={0}
                aria-label={`${status.lead} ${status.value}`}
                className={cn(
                  badgeVariants({ variant: "outline" }),
                  "max-w-full gap-1 border-border bg-surface px-2.5 py-1 text-body font-normal",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "me-1 h-1.5 w-1.5 shrink-0 rounded-full",
                    isStatusConnected ? MODE_TONE[active].dot : "bg-fg-3",
                  )}
                />
                <span className="shrink-0 text-fg-2">
                  {t(`mode.names.${active}`)}
                </span>
                <span aria-hidden="true" className="text-fg-3">
                  ·
                </span>
                <span className="min-w-0 truncate font-medium text-fg-1">
                  {active === "stack" ? nameOf(routeId) : status.value}
                </span>
              </span>
            )}
          </HoverTip>,
          statusSlot,
        )}
      {showBarTabs && renderModeTabs(false)}
      <div
        ref={scrollRef}
        id="main-content"
        className={cn(
          "min-h-0 flex-1 overflow-y-auto scroll-stable overflow-x-hidden",
          oioiVisual ? "px-5 pb-12 pt-6 sm:px-7" : "px-6 pb-12 pt-3",
        )}
      >
        <div
          className={cn(
            oioiVisual && "mx-auto w-full max-w-[1160px] space-y-7",
          )}
        >
          {notices.length > 0 && (
            <div role="status" className="mb-3 flex flex-col gap-2">
              {notices}
            </div>
          )}
          {topSlot ? (
            <div className={oioiVisual ? undefined : "mb-4"}>{topSlot}</div>
          ) : null}
          <ProviderList
            {...listCallbacks}
            oioiVisual={oioiVisual}
            searchTerm={searchTerm}
            onSearchTermChange={onSearchTermChange}
            hideInternalSearchField={hideInternalSearchField}
            mirrorPlaceholderCard={mirrorPlaceholderCard}
            providers={providers}
            currentProviderId={currentProviderId}
            appId={app}
            isLoading={isLoading}
            onSwitch={(provider) => void onSwitch(provider)}
            switchMode={switchMode}
            searchSlot={
              hideInternalSearchField || !showBarTabs ? undefined : searchSlot
            }
          />
        </div>
      </div>

      <ModeDialog
        app={app}
        state={dialog}
        active={active}
        providers={dialogProviders}
        directId={directId}
        eligibleIds={eligibleIds}
        defaultPick={
          oioiVisual && app === "codex"
            ? (oioiDefaultRouteId ?? routeId ?? directId)
            : (routeId ?? directId)
        }
        stackMembers={(stack?.members ?? []).map((member) => ({
          id: member.providerId,
          name: nameOf(member.providerId),
          models: member.memberModels,
        }))}
        stackSubagent={
          app === "codex" && settings
            ? {
                models: stack?.subagentModels ?? [],
                value: stackSubagentValue(settings),
              }
            : undefined
        }
        onClose={() => setDialog(null)}
        onEnter={enterMode}
        onExit={(useProviderId) =>
          modeActions.exitToDirect({
            directProviderId: directId,
            useProviderId,
            providerName: nameOf(useProviderId ?? directId),
          })
        }
        onSwitchDirect={(providerId) => {
          const provider = providers[providerId];
          if (provider) void onSwitch(provider, { acknowledgedRouting: true });
        }}
      />

      {appHas(app, "localProxy") && (
        <RouteSettingsSheet
          app={app}
          open={routeSettingsOpen}
          onOpenChange={setRouteSettingsOpen}
          onOpenSettings={onOpenRoutingSettings}
        />
      )}

      {app === "codex" && !oioiVisual && (
        <StackSettingsSheet
          open={stackSettingsOpen}
          onOpenChange={setStackSettingsOpen}
          // 默认那家不发布 `ccs-*` 模型
          models={(stack?.subagentModels ?? []).filter(
            (model) => model.providerId !== routeId,
          )}
          // 官方做默认那家时，合并目录里有官方的 codex-auto-review，自动审批默认用它
          routeOfficial={
            !!routeId &&
            (routeId === CODEX_OFFICIAL_PROVIDER_ID ||
              providers[routeId]?.category === "official")
          }
        />
      )}

      <ConfirmDialog
        isOpen={confirmFailover}
        variant="info"
        title={t("confirm.failover.title")}
        message={t("confirm.failover.message")}
        confirmText={t("confirm.failover.confirm")}
        onConfirm={() => void confirmFailoverOn()}
        onCancel={() => setConfirmFailover(false)}
      />
    </>
  );
}
