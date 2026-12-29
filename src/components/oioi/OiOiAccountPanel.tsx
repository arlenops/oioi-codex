import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useTranslation } from "react-i18next";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import {
  Activity,
  Archive,
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Crown,
  ExternalLink,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Pencil,
  Plug,
  RefreshCw,
  Search,
  Share2,
  Sparkles,
  Terminal,
  Play,
  X,
} from "lucide-react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { HoverTip } from "@/components/ui/hover-tip";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { settingsApi } from "@/lib/api";
import { copyText } from "@/lib/clipboard";
import { toast } from "@/lib/toast";
import { launchCelebrationFireworks } from "@/utils/celebrationFireworks";
import {
  reconcileKnownSubscriptions,
  resolveSubscriptionOwnerKey,
  type DetectedSubscriptionEntry,
} from "@/lib/oioiSubscriptionCelebration";
import { sanitizeUpstreamBrandingText } from "@/utils/errorUtils";
import { syncCodexImageCapabilityForProvider } from "@/components/oioi/imageCapabilitySync";
import { OIOI_MANAGED_PROVIDER_ID } from "@/components/providers/codexModeDisplay";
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
  type OiOiModelPricingView,
  type OiOiPortalTicketCategory,
  type OiOiSessionView,
  type OiOiSubscriptionSummary,
} from "@/lib/api/oioiAccount";
import {
  OiOiDesktopZhUnlockDialog,
  formatCompactYuan,
} from "@/components/oioi/OiOiDesktopZhUnlockDialog";
import { OiOiCodexTutorialDialog } from "@/components/oioi/OiOiCodexTutorialDialog";
import { OiOiEnvCheckDialog } from "@/components/oioi/OiOiEnvCheckDialog";
import { OiOiInviteDialog } from "@/components/oioi/OiOiInviteDialog";
import { OiOiLowBalanceDialog } from "@/components/oioi/OiOiLowBalanceDialog";
import { OiOiModelConfigDialog } from "@/components/oioi/OiOiModelConfigDialog";
import { ModelBrandBadge } from "@/components/oioi/ModelBrandBadge";
import {
  buildPricingModelLookup,
  resolveModelPresentation,
  type ModelPresentation,
} from "@/components/oioi/modelVisualMeta";
import { isUnsupportedCodexModel } from "@/components/oioi/modelConfigUtils";
import { OiOiPlanTabsRail } from "@/components/oioi/OiOiPlanTabsRail";
import { OiOiQuickGuideDialog } from "@/components/oioi/OiOiQuickGuideDialog";
import { OiOiHeroLaunchButton } from "@/components/oioi/OiOiHeroLaunchButton";
import {
  OiOiQuotaWaterLayer,
  QUOTA_WATER_BOTTOM_TEXT_IN_LIQUID_PCT,
  QUOTA_WATER_TOP_TEXT_IN_LIQUID_PCT,
  type QuotaWaterBurstRequest,
} from "@/components/oioi/OiOiQuotaWaterLayer";
import { OiOiRedeemDialog } from "@/components/oioi/OiOiRedeemDialog";
import { OiOiTopUpDialog } from "@/components/oioi/OiOiTopUpDialog";
import {
  clearOiOiModelSyncContext,
  getCachedOiOiModelPricing,
  peekCachedOiOiModelPricing,
  setOiOiModelSyncContext,
  syncManagedCodexModelsFromPlaza,
} from "@/components/oioi/oioiModelPlazaSync";
import {
  clearOiOiAccountPanelSnapshot,
  resolveInitialOiOiAccountPanelSnapshot,
  saveOiOiAccountPanelSnapshot,
} from "@/components/oioi/oioiAccountPanelCache";
import { handleDesktopLaunchOutcome } from "@/components/oioi/desktopLaunchFeedback";
import { openCodexRestartReminder } from "@/utils/codexRestartReminder";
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
  initialBootstrap?: OiOiBootstrapView | null;
  onProvidersMutated?: () => void;
  onSkillsMutated?: () => void;
  onAuthStateChange?: (authenticated: boolean) => void;
  onUnreadPortalCountChange?: (count: number) => void;
  onManualRefresh?: () => void;
  onOpenTickets?: (category?: OiOiPortalTicketCategory) => void;
  onOpenTerminal?: () => void;
  loginRequestNonce?: number;
  subscriptionRefreshNonce?: number;
  modeTabsSlotRef?: (node: HTMLDivElement | null) => void;
  onToggleExtendedMode?: (enabled: boolean) => void | Promise<void>;
  extendedModePending?: boolean;
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) {
    return sanitizeUpstreamBrandingText(err.message);
  }
  if (typeof err === "string" && err.trim()) {
    return sanitizeUpstreamBrandingText(err);
  }
  return sanitizeUpstreamBrandingText(fallback);
}

function formatQuotaPercent(pct: number): string {
  if (!Number.isFinite(pct) || pct <= 0) return "0%";
  const clamped = Math.min(100, Math.max(0, pct));
  return `${Math.round(clamped)}%`;
}

const OIOI_HOME_URL = "https://oioibot.com";

export const QUOTA_AUTO_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
export const COUNTDOWN_TICK_INTERVAL_MS = 60 * 1000;
export const QUICK_GUIDE_SEEN_STORAGE_KEY = "oioi-codex:quickGuideSeen:v1";
const QUICK_GUIDE_AUTO_OPEN_DELAY_MS = 550;
const QUICK_GUIDE_RETRY_DELAY_MS = 600;

function hasSeenQuickGuide(): boolean {
  try {
    return window.localStorage.getItem(QUICK_GUIDE_SEEN_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function markQuickGuideSeen(): void {
  try {
    window.localStorage.setItem(QUICK_GUIDE_SEEN_STORAGE_KEY, "1");
  } catch {
    // ignore storage errors in restricted environments
  }
}

function hasExternalOpenDialog(): boolean {
  if (typeof document === "undefined") return false;
  return document.querySelector('[role="dialog"][data-state="open"]') !== null;
}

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

const PANEL_SHELL_CLASS = "overflow-hidden rounded-[26px] apple-surface";

const BENTO_CARD_CLASS = "rounded-[22px] apple-card p-5 sm:p-6";

const ACTION_PILL_CLASS =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-black/[0.06] bg-white/70 px-3.5 text-xs font-medium text-[#1d1d1f] backdrop-blur-md transition-all duration-150 hover:bg-white/95 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 dark:border-white/[0.1] dark:bg-white/[0.08] dark:text-white dark:hover:bg-white/[0.14]";

const PRIMARY_PILL_CLASS =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-[#1d1d1f] px-4 text-xs font-semibold text-white shadow-sm transition-all duration-150 hover:opacity-85 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 dark:bg-white dark:text-[#1d1d1f]";

export function OiOiAccountPanel({
  managedCurrentModel,
  managedCatalogModels,
  managedCatalogEntries,
  managedBaseUrl,
  codexAppMode = "direct",
  initialBootstrap = null,
  onProvidersMutated,
  onSkillsMutated,
  onAuthStateChange,
  onUnreadPortalCountChange,
  onManualRefresh,
  onOpenTickets,
  onOpenTerminal,
  loginRequestNonce = 0,
  subscriptionRefreshNonce = 0,
  modeTabsSlotRef: _modeTabsSlotRef,
  onToggleExtendedMode,
  extendedModePending = false,
}: OiOiAccountPanelProps) {
  const { t, i18n } = useTranslation();
  const uiLang = resolveUiLang(i18n.language);
  const [initialHydration] = useState(() =>
    resolveInitialOiOiAccountPanelSnapshot(initialBootstrap),
  );
  const initialSnapshot = initialHydration.snapshot;
  const [initializing, setInitializing] = useState(!initialSnapshot);
  const [session, setSession] = useState<OiOiSessionView | null>(
    () => initialSnapshot?.session ?? null,
  );
  const [bootstrap, setBootstrap] = useState<OiOiBootstrapView | null>(
    () => initialSnapshot?.bootstrap ?? null,
  );
  const [syncError, setSyncError] = useState<string | null>(null);
  const initialHydrationRef = useRef(initialHydration);

  const [originInput, setOriginInput] = useState<string>(
    () => initialSnapshot?.session.origin || OIOI_ORIGIN_PRESETS[0].value,
  );
  const [showOriginPicker, setShowOriginPicker] = useState(false);

  const [loggingIn, setLoggingIn] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [refreshingStatus, setRefreshingStatus] = useState(false);
  const [modelConfigOpen, setModelConfigOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelPickerQuery, setModelPickerQuery] = useState("");
  const [modelPickerSide, setModelPickerSide] = useState<"top" | "bottom">(
    "top",
  );
  const [modelPickerWidth, setModelPickerWidth] = useState<number | null>(null);
  const modelSelectorAnchorRef = useRef<HTMLDivElement | null>(null);
  const [switchingModelId, setSwitchingModelId] = useState<string | null>(null);
  const [pricingView, setPricingView] = useState<OiOiModelPricingView | null>(
    () => peekCachedOiOiModelPricing(),
  );
  const [quickGuideOpen, setQuickGuideOpen] = useState(false);
  const [codexTutorialOpen, setCodexTutorialOpen] = useState(false);
  const [lowBalanceOpen, setLowBalanceOpen] = useState(false);
  const [lowBalanceHighlight, setLowBalanceHighlight] = useState(false);
  const [topUpOpen, setTopUpOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [envCheckOpen, setEnvCheckOpen] = useState(false);
  const [launchingApp, setLaunchingApp] = useState(false);
  const [zhLaunchEnabled, setZhLaunchEnabled] = useState(
    () => initialSnapshot?.zhLaunchEnabled ?? false,
  );
  const [savingZhLaunch, setSavingZhLaunch] = useState(false);
  const [desktopZhUnlockOpen, setDesktopZhUnlockOpen] = useState(false);
  const [restartConfirmApp, setRestartConfirmApp] = useState<string | null>(
    null,
  );
  const [restartConfirmDetail, setRestartConfirmDetail] = useState<
    string | null
  >(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [copiedHeaderField, setCopiedHeaderField] = useState<
    "userId" | "managedUsername" | null
  >(null);
  const [nowUnixSeconds, setNowUnixSeconds] = useState(() =>
    Math.floor(Date.now() / 1000),
  );
  const [plansByNewapiId, setPlansByNewapiId] = useState<
    Record<number, OiOiCodexPlan>
  >(() => initialSnapshot?.plansByNewapiId ?? {});
  const [selectedSubId, setSelectedSubId] = useState<number | null>(
    () => initialSnapshot?.selectedSubId ?? null,
  );
  const [previewingExhaustedId, setPreviewingExhaustedId] = useState<
    number | null
  >(null);
  const [stowedPopoverOpen, setStowedPopoverOpen] = useState(false);
  const [activePlansPopoverOpen, setActivePlansPopoverOpen] = useState(false);
  const [launchProject, setLaunchProject] = useState<"codex" | "workbuddy">(
    () => initialSnapshot?.launchProject ?? "codex",
  );
  const [refillAmountUsd, setRefillAmountUsd] = useState<number | null>(null);
  const [waterAnimCycle, setWaterAnimCycle] = useState(1);
  const [waterBurstByBar, setWaterBurstByBar] = useState<{
    weekly: QuotaWaterBurstRequest | null;
    total: QuotaWaterBurstRequest | null;
  }>({ weekly: null, total: null });

  const triggerWaterRiseAnimation = useCallback(() => {
    setWaterAnimCycle((cycle) => cycle + 1);
  }, []);

  const triggerRefillAnimation = useCallback((deltaUsd: number) => {
    if (!Number.isFinite(deltaUsd) || deltaUsd < 0.01) return;
    setRefillAmountUsd(Math.round(deltaUsd * 100) / 100);
    if (refillTimerRef.current !== null) {
      window.clearTimeout(refillTimerRef.current);
    }
    refillTimerRef.current = window.setTimeout(() => {
      setRefillAmountUsd(null);
      refillTimerRef.current = null;
    }, 2800);
  }, []);

  const burstNonceRef = useRef(0);

  const triggerBarBubbleBurst = useCallback(
    (barId: "weekly" | "total", originLeftPct = 50, count = 4) => {
      const nonce = ++burstNonceRef.current;
      setWaterBurstByBar((prev) => ({
        ...prev,
        [barId]: { nonce, originLeftPct, count },
      }));
    },
    [],
  );

  const triggerAllBarsBubbleBurst = useCallback((count = 5) => {
    const weeklyNonce = ++burstNonceRef.current;
    const totalNonce = ++burstNonceRef.current;
    setWaterBurstByBar({
      weekly: { nonce: weeklyNonce, originLeftPct: 50, count },
      total: { nonce: totalNonce, originLeftPct: 50, count },
    });
  }, []);

  const handleSelectActiveSub = useCallback(
    (subId: number) => {
      setPreviewingExhaustedId(null);
      setSelectedSubId(subId);
      setActivePlansPopoverOpen(false);
      setStowedPopoverOpen(false);
      triggerAllBarsBubbleBurst(5);
    },
    [triggerAllBarsBubbleBurst],
  );

  const handleWaterTankClick = useCallback(
    (
      event: React.MouseEvent<HTMLDivElement>,
      barId: "weekly" | "total",
      availablePct: number,
    ) => {
      if (availablePct <= 0) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("button")) return;
      const rect = event.currentTarget.getBoundingClientRect();
      const clickX =
        rect.width > 0 ? ((event.clientX - rect.left) / rect.width) * 100 : 50;
      triggerBarBubbleBurst(barId, clickX, 4);
    },
    [triggerBarBubbleBurst],
  );

  const copyTimerRef = useRef<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const refillTimerRef = useRef<number | null>(null);
  const quotaCardRef = useRef<HTMLDivElement | null>(null);
  const subscriptionRemainingRef = useRef<number | null>(null);
  const promptedLowBalanceKeysRef = useRef<Set<string>>(new Set());
  const syncingRef = useRef(false);
  const refreshingStatusRef = useRef(false);
  const hasBootstrapRef = useRef(false);
  const bootstrapRef = useRef<OiOiBootstrapView | null>(bootstrap);
  const tRef = useRef(t);
  const lastStatusRefreshAtRef = useRef(
    initialSnapshot?.lastStatusRefreshAt ?? 0,
  );
  const plansFetchingRef = useRef(false);
  const plansLoadedRef = useRef(initialSnapshot?.plansLoaded ?? false);

  syncingRef.current = syncing;
  hasBootstrapRef.current = Boolean(bootstrap);
  bootstrapRef.current = bootstrap;
  tRef.current = t;

  useEffect(() => {
    const snap = initialHydrationRef.current.snapshot;
    if (!snap?.bootstrap) return;
    const ownerKey = resolveSubscriptionOwnerKey(
      snap.bootstrap.account?.oioiUserId,
      snap.bootstrap.user?.id,
      snap.bootstrap.account?.id,
    );
    reconcileKnownSubscriptions(ownerKey, snap.bootstrap.subscription, {
      mode: "seed_only",
    });
  }, []);

  const celebrateNewPlansArrival = useCallback(
    (newPlans: DetectedSubscriptionEntry[], existingRefillDelta = 0) => {
      if (newPlans.length === 0) return;
      launchCelebrationFireworks("new_plan");
      setPreviewingExhaustedId(null);
      const firstNewId = newPlans.find((item) => item.id && item.id > 0)?.id;
      if (firstNewId) {
        setSelectedSubId(firstNewId);
      }
      triggerWaterRiseAnimation();
      if (existingRefillDelta <= 0) {
        const addedUsd = newPlans.reduce(
          (sum, item) =>
            item.unlimitedQuota || item.remainingUsd <= 0
              ? sum
              : sum + item.remainingUsd,
          0,
        );
        if (addedUsd >= 0.01) {
          triggerRefillAnimation(addedUsd);
        }
      }
      const translate = tRef.current;
      const leadPlanName =
        newPlans[0]?.title ||
        translate("oioiAccount.activeSubscriptionFallback");
      toast.success(
        newPlans.length === 1
          ? translate("oioiAccount.newPlanArrivedToast", { plan: leadPlanName })
          : translate("oioiAccount.newPlansArrivedToast", {
              count: newPlans.length,
              plan: leadPlanName,
            }),
      );
    },
    [triggerRefillAnimation, triggerWaterRiseAnimation],
  );

  useEffect(() => {
    if (!session?.authenticated || !bootstrap) return;
    saveOiOiAccountPanelSnapshot({
      session,
      bootstrap,
      plansByNewapiId,
      plansLoaded: plansLoadedRef.current,
      zhLaunchEnabled,
      selectedSubId,
      launchProject,
      lastStatusRefreshAt: lastStatusRefreshAtRef.current || Date.now(),
    });
  }, [
    bootstrap,
    launchProject,
    plansByNewapiId,
    selectedSubId,
    session,
    zhLaunchEnabled,
  ]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
      if (refillTimerRef.current !== null) {
        window.clearTimeout(refillTimerRef.current);
      }
    };
  }, []);

  const effectiveCurrentModel =
    managedCurrentModel?.trim() || bootstrap?.currentModel || "";
  const configuredCatalogCount =
    managedCatalogEntries?.length ?? managedCatalogModels?.length ?? 0;

  useEffect(() => {
    if (!session?.authenticated) return;
    if (pricingView && !modelPickerOpen) return;
    let cancelled = false;
    void getCachedOiOiModelPricing().then((data) => {
      if (!cancelled && data) {
        setPricingView(data);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [session?.authenticated, modelPickerOpen, pricingView]);

  const pricingLookup = useMemo(
    () => buildPricingModelLookup(pricingView),
    [pricingView],
  );

  const catalogEntryMap = useMemo(() => {
    const map = new Map<string, CodexCatalogModel>();
    for (const entry of managedCatalogEntries ?? []) {
      const id = entry.model?.trim();
      if (id) map.set(id, entry);
    }
    return map;
  }, [managedCatalogEntries]);

  const pickerModels = useMemo<ModelPresentation[]>(() => {
    const baseUrl = managedBaseUrl ?? bootstrap?.baseUrl;
    const rawIds: string[] = [];
    if (managedCatalogEntries && managedCatalogEntries.length > 0) {
      for (const entry of managedCatalogEntries) {
        if (entry.model?.trim()) rawIds.push(entry.model.trim());
      }
    } else if (managedCatalogModels && managedCatalogModels.length > 0) {
      for (const id of managedCatalogModels) {
        if (id?.trim()) rawIds.push(id.trim());
      }
    } else if (bootstrap?.models && bootstrap.models.length > 0) {
      for (const id of bootstrap.models) {
        if (id?.trim()) rawIds.push(id.trim());
      }
    }

    const seen = new Set<string>();
    const orderedIds: string[] = [];
    if (effectiveCurrentModel) {
      seen.add(effectiveCurrentModel);
      orderedIds.push(effectiveCurrentModel);
    }
    for (const id of rawIds) {
      if (seen.has(id)) continue;
      if (isUnsupportedCodexModel(id)) continue;
      seen.add(id);
      orderedIds.push(id);
    }

    return orderedIds.map((modelId) =>
      resolveModelPresentation({
        modelId,
        catalogEntry: catalogEntryMap.get(modelId),
        pricingEntry: pricingLookup.get(modelId.toLowerCase()),
        lang: uiLang,
        isDefault: modelId === effectiveCurrentModel,
        baseUrl,
      }),
    );
  }, [
    managedBaseUrl,
    bootstrap?.baseUrl,
    bootstrap?.models,
    managedCatalogEntries,
    managedCatalogModels,
    effectiveCurrentModel,
    catalogEntryMap,
    pricingLookup,
    uiLang,
  ]);

  const filteredPickerModels = useMemo(() => {
    const q = modelPickerQuery.trim().toLowerCase();
    if (!q) return pickerModels;
    return pickerModels.filter(
      (item) =>
        item.modelId.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.vendorName.toLowerCase().includes(q) ||
        (item.tag?.toLowerCase().includes(q) ?? false),
    );
  }, [pickerModels, modelPickerQuery]);

  const activeModelPresentation = useMemo<ModelPresentation>(() => {
    const existing = pickerModels.find(
      (item) => item.modelId === effectiveCurrentModel,
    );
    if (existing) return existing;
    return resolveModelPresentation({
      modelId:
        effectiveCurrentModel || t("oioiAccount.defaultModelPlaceholder"),
      catalogEntry: effectiveCurrentModel
        ? catalogEntryMap.get(effectiveCurrentModel)
        : undefined,
      pricingEntry: effectiveCurrentModel
        ? pricingLookup.get(effectiveCurrentModel.toLowerCase())
        : undefined,
      lang: uiLang,
      isDefault: Boolean(effectiveCurrentModel),
      baseUrl: managedBaseUrl ?? bootstrap?.baseUrl,
    });
  }, [
    pickerModels,
    effectiveCurrentModel,
    catalogEntryMap,
    pricingLookup,
    uiLang,
    managedBaseUrl,
    bootstrap?.baseUrl,
    t,
  ]);

  const handleQuickSelectModel = useCallback(
    async (modelId: string) => {
      if (switchingModelId) return;
      if (modelId === effectiveCurrentModel) {
        setModelPickerOpen(false);
        setModelPickerQuery("");
        return;
      }
      setSwitchingModelId(modelId);
      try {
        const updated = await oioiAccountApi.setModel(modelId);
        const resolved = updated || modelId;
        setBootstrap((prev) =>
          prev ? { ...prev, currentModel: resolved } : prev,
        );
        setModelPickerOpen(false);
        setModelPickerQuery("");
        openCodexRestartReminder({
          summary: t("oioiAccount.modelPickerSwitchSuccess", {
            model: resolved,
          }),
        });
        onProvidersMutated?.();
      } catch (err) {
        const msg =
          err instanceof Error && err.message.trim()
            ? sanitizeUpstreamBrandingText(err.message)
            : typeof err === "string" && err.trim()
              ? sanitizeUpstreamBrandingText(err)
              : t("oioiAccount.modelPickerSwitchError");
        toast.error(msg);
      } finally {
        setSwitchingModelId(null);
      }
    },
    [effectiveCurrentModel, switchingModelId, t, onProvidersMutated],
  );
  const desktopZhEntitlement = bootstrap?.desktopZhEntitlement ?? null;
  const isDesktopZhLocked = Boolean(
    desktopZhEntitlement?.paywallEnabled && !desktopZhEntitlement.unlocked,
  );
  const compactZhUnlockPrice = formatCompactYuan(
    desktopZhEntitlement?.price,
    desktopZhEntitlement?.priceFen,
  );

  const loadBootstrap = useCallback(
    async (silent = false, options?: { animateWater?: boolean }) => {
      const hadBootstrapBefore = hasBootstrapRef.current;
      const shouldAnimateWater =
        options?.animateWater ?? (!silent || !hadBootstrapBefore);
      syncingRef.current = true;
      setSyncing(true);
      setSyncError(null);
      try {
        const [data, plansRes] = await Promise.all([
          oioiAccountApi.bootstrap(),
          typeof oioiAccountApi.listPlans === "function"
            ? oioiAccountApi.listPlans().catch(() => null)
            : Promise.resolve(null),
        ]);
        setOiOiModelSyncContext({
          currentGroup: data.account.currentGroup,
          defaultModel: data.defaultModel,
          models: data.models,
          baseUrl: data.baseUrl,
        });
        let nextData = data;
        if (!silent) {
          const syncRes = await syncManagedCodexModelsFromPlaza({
            currentGroup: data.account.currentGroup,
            currentModel: data.currentModel,
            bootstrapDefaultModel: data.defaultModel,
            bootstrapModels: data.models,
            baseUrl: data.baseUrl,
            preserveActiveProvider: true,
            force: true,
          }).catch(() => null);
          if (syncRes?.synced && syncRes.currentModel) {
            nextData = { ...data, currentModel: syncRes.currentModel };
          }
        }
        const nowMs = Date.now();
        lastStatusRefreshAtRef.current = nowMs;
        setNowUnixSeconds(Math.floor(nowMs / 1000));
        if (plansRes) {
          setPlansByNewapiId(buildPlansMap(plansRes.items));
          plansLoadedRef.current = true;
        }
        const prevRemaining = subscriptionRemainingRef.current;
        const nextRemaining =
          nextData.subscription?.hasActive &&
          typeof nextData.subscription.remainingUsd === "number"
            ? nextData.subscription.remainingUsd
            : nextData.subscription?.activeSubscriptions?.[0]?.remainingUsd;
        const refillDelta =
          prevRemaining !== null &&
          typeof nextRemaining === "number" &&
          nextRemaining - prevRemaining >= 0.01
            ? nextRemaining - prevRemaining
            : 0;
        const ownerKey = resolveSubscriptionOwnerKey(
          nextData.account?.oioiUserId,
          nextData.user?.id,
          nextData.account?.id,
        );
        const { newPlans } = reconcileKnownSubscriptions(
          ownerKey,
          nextData.subscription,
          { mode: "detect" },
        );
        setBootstrap(nextData);
        if (newPlans.length > 0) {
          celebrateNewPlansArrival(newPlans, refillDelta);
        } else {
          if (refillDelta > 0) {
            triggerRefillAnimation(refillDelta);
          }
          if (shouldAnimateWater || refillDelta > 0) {
            triggerWaterRiseAnimation();
          }
        }
        if (
          nextData.desktopZhEntitlement?.paywallEnabled &&
          !nextData.desktopZhEntitlement.unlocked
        ) {
          setZhLaunchEnabled(false);
        }
        setSession({
          authenticated: true,
          origin: nextData.origin,
          user: nextData.user,
        });
        onAuthStateChange?.(true);
        onUnreadPortalCountChange?.(nextData.unreadPortalCount ?? 0);
        onProvidersMutated?.();
        if (silent) {
          void syncManagedCodexModelsFromPlaza({
            currentGroup: nextData.account.currentGroup,
            currentModel: nextData.currentModel,
            bootstrapDefaultModel: nextData.defaultModel,
            bootstrapModels: nextData.models,
            baseUrl: nextData.baseUrl,
            preserveActiveProvider: true,
            force: false,
          })
            .then((syncRes) => {
              if (!syncRes?.synced || !hasBootstrapRef.current) return;
              if (syncRes.currentModel) {
                setBootstrap((prev) =>
                  prev
                    ? {
                        ...prev,
                        currentModel: syncRes.currentModel || prev.currentModel,
                      }
                    : prev,
                );
              }
              if (syncRes.changed) {
                onProvidersMutated?.();
              }
            })
            .catch(() => undefined);
        } else if (newPlans.length === 0) {
          toast.success(
            nextData.syncedToLive === false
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
          clearOiOiAccountPanelSnapshot();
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
      celebrateNewPlansArrival,
      onAuthStateChange,
      onProvidersMutated,
      onUnreadPortalCountChange,
      triggerRefillAnimation,
      triggerWaterRiseAnimation,
    ],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { snapshot: seededSnapshot, source } = initialHydrationRef.current;
      if (source === "prop" && seededSnapshot) {
        const seededBootstrap = seededSnapshot.bootstrap;
        try {
          setOiOiModelSyncContext({
            currentGroup: seededBootstrap.account.currentGroup,
            defaultModel: seededBootstrap.defaultModel,
            models: seededBootstrap.models,
            baseUrl: seededBootstrap.baseUrl,
          });
          lastStatusRefreshAtRef.current = Date.now();
          if (
            seededBootstrap.desktopZhEntitlement?.paywallEnabled &&
            !seededBootstrap.desktopZhEntitlement.unlocked
          ) {
            setZhLaunchEnabled(false);
          }
          onAuthStateChange?.(true);
          onUnreadPortalCountChange?.(seededBootstrap.unreadPortalCount ?? 0);
          if (seededBootstrap.origin) {
            setOriginInput(seededBootstrap.origin);
          }
          const zhEnabled =
            typeof oioiAccountApi.getDesktopZhLaunch === "function"
              ? await oioiAccountApi.getDesktopZhLaunch().catch(() => null)
              : null;
          if (cancelled) return;
          if (typeof zhEnabled === "boolean") {
            setZhLaunchEnabled(
              seededBootstrap.desktopZhEntitlement?.paywallEnabled &&
                !seededBootstrap.desktopZhEntitlement.unlocked
                ? false
                : zhEnabled,
            );
          }
        } finally {
          if (!cancelled) {
            setInitializing(false);
          }
        }
        return;
      }

      if ((source === "memory" || source === "storage") && seededSnapshot) {
        const cachedBootstrap = seededSnapshot.bootstrap;
        setOiOiModelSyncContext({
          currentGroup: cachedBootstrap.account.currentGroup,
          defaultModel: cachedBootstrap.defaultModel,
          models: cachedBootstrap.models,
          baseUrl: cachedBootstrap.baseUrl,
        });
        onAuthStateChange?.(true);
        onUnreadPortalCountChange?.(cachedBootstrap.unreadPortalCount ?? 0);
        try {
          const [sess, zhEnabled] = await Promise.all([
            oioiAccountApi.getSession(),
            typeof oioiAccountApi.getDesktopZhLaunch === "function"
              ? oioiAccountApi.getDesktopZhLaunch().catch(() => null)
              : Promise.resolve(null),
          ]);
          if (cancelled) return;
          if (!sess.authenticated) {
            clearOiOiAccountPanelSnapshot();
            setSession(sess);
            setBootstrap(null);
            setPlansByNewapiId({});
            setSelectedSubId(null);
            plansLoadedRef.current = false;
            onAuthStateChange?.(false);
            onUnreadPortalCountChange?.(0);
            return;
          }
          setSession(sess);
          if (sess.origin) {
            setOriginInput(sess.origin);
          }
          if (typeof zhEnabled === "boolean") {
            setZhLaunchEnabled(
              cachedBootstrap.desktopZhEntitlement?.paywallEnabled &&
                !cachedBootstrap.desktopZhEntitlement.unlocked
                ? false
                : zhEnabled,
            );
          }
          await loadBootstrap(true);
        } catch (err) {
          if (!cancelled) {
            setSyncError(errorMessage(err, "读取登录状态失败"));
          }
        }
        return;
      }

      try {
        const [sess, zhEnabled] = await Promise.all([
          oioiAccountApi.getSession(),
          typeof oioiAccountApi.getDesktopZhLaunch === "function"
            ? oioiAccountApi.getDesktopZhLaunch().catch(() => null)
            : Promise.resolve(null),
        ]);
        if (cancelled) return;
        if (typeof zhEnabled === "boolean") {
          setZhLaunchEnabled(zhEnabled);
        }
        setSession(sess);
        onAuthStateChange?.(Boolean(sess.authenticated));
        if (sess.origin) {
          setOriginInput(sess.origin);
        }
        if (sess.authenticated) {
          await loadBootstrap(true);
        } else {
          clearOiOiAccountPanelSnapshot();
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
  }, [loadBootstrap, onAuthStateChange, onUnreadPortalCountChange]);

  const handleLogin = useCallback(async () => {
    setLoggingIn(true);
    setSyncError(null);
    try {
      const data = await oioiAccountApi.login(
        import.meta.env.DEV ? originInput : undefined,
      );
      setOiOiModelSyncContext({
        currentGroup: data.account.currentGroup,
        defaultModel: data.defaultModel,
        models: data.models,
        baseUrl: data.baseUrl,
      });
      const syncRes = await syncManagedCodexModelsFromPlaza({
        currentGroup: data.account.currentGroup,
        currentModel: data.currentModel,
        bootstrapDefaultModel: data.defaultModel,
        bootstrapModels: data.models,
        baseUrl: data.baseUrl,
        preserveActiveProvider: false,
        force: true,
      }).catch(() => null);
      const nextData =
        syncRes?.synced && syncRes.currentModel
          ? { ...data, currentModel: syncRes.currentModel }
          : data;
      if (data.syncedToLive !== false) {
        await syncCodexImageCapabilityForProvider({
          id: OIOI_MANAGED_PROVIDER_ID,
        }).catch(() => undefined);
        onSkillsMutated?.();
      }
      const nowMs = Date.now();
      lastStatusRefreshAtRef.current = nowMs;
      setNowUnixSeconds(Math.floor(nowMs / 1000));
      const ownerKey = resolveSubscriptionOwnerKey(
        nextData.account?.oioiUserId,
        nextData.user?.id,
        nextData.account?.id,
      );
      const { newPlans } = reconcileKnownSubscriptions(
        ownerKey,
        nextData.subscription,
        { mode: "detect" },
      );
      setBootstrap(nextData);
      if (newPlans.length > 0) {
        celebrateNewPlansArrival(newPlans);
      } else {
        triggerWaterRiseAnimation();
      }
      setSession({
        authenticated: true,
        origin: nextData.origin,
        user: nextData.user,
      });
      onAuthStateChange?.(true);
      onUnreadPortalCountChange?.(nextData.unreadPortalCount ?? 0);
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
    celebrateNewPlansArrival,
    onAuthStateChange,
    onProvidersMutated,
    onSkillsMutated,
    onUnreadPortalCountChange,
    originInput,
    triggerWaterRiseAnimation,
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
        setOiOiModelSyncContext({
          currentGroup: next.account.currentGroup,
        });
        const prevBootstrap = bootstrapRef.current;
        const mergedAccount = prevBootstrap
          ? mergeAccountSummary(prevBootstrap.account, next.account)
          : next.account;
        const ownerKey = resolveSubscriptionOwnerKey(
          mergedAccount?.oioiUserId,
          prevBootstrap?.user?.id,
          mergedAccount?.id,
        );
        const { newPlans } = reconcileKnownSubscriptions(
          ownerKey,
          next.subscription,
          { mode: "detect" },
        );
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
        if (newPlans.length > 0) {
          celebrateNewPlansArrival(newPlans);
          void loadPlanCatalog(true);
          if (!silent) {
            onManualRefresh?.();
          }
        } else if (!silent) {
          triggerWaterRiseAnimation();
          onManualRefresh?.();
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
    [
      celebrateNewPlansArrival,
      loadPlanCatalog,
      onManualRefresh,
      onUnreadPortalCountChange,
      t,
      triggerWaterRiseAnimation,
    ],
  );

  const isAuthenticated = Boolean(session?.authenticated);
  const hasBootstrap = Boolean(bootstrap);
  const hasActiveSub = Boolean(bootstrap?.subscription?.hasActive);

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

  const subscriptionView = useMemo(() => {
    const sub = bootstrap?.subscription;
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

    const isExpiredOrInactiveItem = (
      item: OiOiActiveSubscriptionItem,
    ): boolean => {
      const status = (item.status ?? "").trim().toLowerCase();
      if (status && status !== "active") {
        return true;
      }
      return item.endTime > 0 && item.endTime <= nowUnixSeconds;
    };

    const isExhaustedItem = (item: OiOiActiveSubscriptionItem): boolean => {
      const itemPlan =
        item.planId > 0 ? plansByNewapiId[item.planId] : undefined;
      const quota = resolveSubscriptionQuota(item, itemPlan, nowUnixSeconds);
      const unexpired = item.endTime <= 0 || item.endTime > nowUnixSeconds;
      return (
        unexpired &&
        !quota.unlimitedTotal &&
        quota.totalCapUsd > 0 &&
        quota.totalRemainingUsd <= 0.0001
      );
    };

    const liveActiveSubs = activeSubs.filter(
      (item) => !isExpiredOrInactiveItem(item),
    );
    const availableSubs = liveActiveSubs.filter(
      (item) => !isExhaustedItem(item),
    );
    const exhaustedSubs = liveActiveSubs.filter(isExhaustedItem);

    const activeIds = new Set(liveActiveSubs.map((item) => item.id));
    const seenInactiveIds = new Set<number>();
    const inactivePool: OiOiActiveSubscriptionItem[] = [];
    for (const item of [
      ...activeSubs.filter(isExpiredOrInactiveItem),
      ...(sub?.inactiveSubscriptions ?? []),
    ]) {
      if (activeIds.has(item.id) || seenInactiveIds.has(item.id)) {
        continue;
      }
      seenInactiveIds.add(item.id);
      inactivePool.push(item);
    }
    inactivePool.sort((a, b) => (b.endTime || 0) - (a.endTime || 0));

    const stowedEntries: Array<{
      item: OiOiActiveSubscriptionItem;
      kind: "exhausted" | "expired" | "inactive";
    }> = [
      ...exhaustedSubs.map((item) => ({
        item,
        kind: "exhausted" as const,
      })),
      ...inactivePool.map((item) => {
        const status = (item.status ?? "").trim().toLowerCase();
        const isExpired =
          status === "expired" ||
          (item.endTime > 0 && item.endTime <= nowUnixSeconds);
        return {
          item,
          kind: isExpired ? ("expired" as const) : ("inactive" as const),
        };
      }),
    ];

    const previewedExhausted =
      previewingExhaustedId !== null
        ? exhaustedSubs.find((item) => item.id === previewingExhaustedId)
        : undefined;
    const activeItem =
      previewedExhausted ??
      availableSubs.find((item) => item.id === selectedSubId) ??
      availableSubs[0] ??
      exhaustedSubs[0];
    const isViewingExhausted = Boolean(
      activeItem && exhaustedSubs.some((item) => item.id === activeItem.id),
    );
    const matchedPlan =
      activeItem && activeItem.planId > 0
        ? plansByNewapiId[activeItem.planId]
        : undefined;
    const resolved = activeItem
      ? resolveSubscriptionQuota(activeItem, matchedPlan, nowUnixSeconds)
      : null;

    const isLowQuotaItem = (item: OiOiActiveSubscriptionItem): boolean => {
      const itemPlan =
        item.planId > 0 ? plansByNewapiId[item.planId] : undefined;
      const quota = resolveSubscriptionQuota(item, itemPlan, nowUnixSeconds);
      return (
        (!quota.unlimitedTotal &&
          quota.totalCapUsd > 0 &&
          quota.totalPct < 20) ||
        (quota.hasWeeklyLimit &&
          quota.weeklyTotalUsd > 0 &&
          quota.weeklyPct < 20)
      );
    };

    const lowBalancePool =
      availableSubs.length > 0 ? availableSubs : activeSubs;
    const lowBalanceCandidate =
      (activeItem && isLowQuotaItem(activeItem)
        ? activeItem
        : lowBalancePool.find(isLowQuotaItem)) ?? null;
    const allActiveSubsLow =
      lowBalancePool.length > 0 && lowBalancePool.every(isLowQuotaItem);

    const titleCounts = new Map<string, number>();
    for (const item of availableSubs) {
      titleCounts.set(
        item.planTitle,
        (titleCounts.get(item.planTitle) ?? 0) + 1,
      );
    }
    const titleIndexes = new Map<string, number>();
    let hasUnlimitedActivePlan = false;
    let stackedRemainingUsd = 0;
    const availablePlanItems = availableSubs.map((item) => {
      const count = titleCounts.get(item.planTitle) ?? 0;
      let tabLabel = item.planTitle;
      if (count > 1) {
        const nextIdx = (titleIndexes.get(item.planTitle) ?? 0) + 1;
        titleIndexes.set(item.planTitle, nextIdx);
        tabLabel = `${item.planTitle} #${nextIdx}`;
      }
      const itemPlan =
        item.planId > 0 ? plansByNewapiId[item.planId] : undefined;
      const itemResolved = resolveSubscriptionQuota(
        item,
        itemPlan,
        nowUnixSeconds,
      );
      if (itemResolved.unlimitedTotal) {
        hasUnlimitedActivePlan = true;
      } else {
        stackedRemainingUsd += Math.max(0, itemResolved.totalRemainingUsd);
      }
      return {
        item,
        tabLabel,
        resolved: itemResolved,
      };
    });

    return {
      sub,
      hasSub,
      subUnavailable,
      activeSubs,
      availableSubs,
      availablePlanItems,
      hasUnlimitedActivePlan,
      stackedRemainingUsd,
      exhaustedSubs,
      stowedEntries,
      activeItem,
      isViewingExhausted,
      resolved,
      lowBalanceTargetSubId: lowBalanceCandidate
        ? lowBalanceCandidate.id
        : null,
      autoPromptLowBalance: allActiveSubsLow,
    };
  }, [
    bootstrap?.subscription,
    nowUnixSeconds,
    plansByNewapiId,
    previewingExhaustedId,
    selectedSubId,
    t,
  ]);

  useEffect(() => {
    if (subscriptionView.availableSubs.length <= 1 && activePlansPopoverOpen) {
      setActivePlansPopoverOpen(false);
    }
  }, [activePlansPopoverOpen, subscriptionView.availableSubs.length]);

  const lowBalanceTargetSubId = subscriptionView.lowBalanceTargetSubId;
  const autoPromptLowBalance = subscriptionView.autoPromptLowBalance;
  subscriptionRemainingRef.current = subscriptionView.hasSub
    ? (subscriptionView.resolved?.totalRemainingUsd ??
      subscriptionView.sub?.remainingUsd ??
      null)
    : null;

  useEffect(() => {
    if (!isAuthenticated || !hasBootstrap || !autoPromptLowBalance) {
      return;
    }
    const accountKey =
      bootstrap?.account.id || bootstrap?.user.id || session?.user?.id || 0;
    const dedupeKey = `oioi-codex:lowBalancePrompted:${accountKey}`;
    if (promptedLowBalanceKeysRef.current.has(dedupeKey)) {
      return;
    }
    try {
      if (window.sessionStorage.getItem(dedupeKey) === "1") {
        promptedLowBalanceKeysRef.current.add(dedupeKey);
        return;
      }
    } catch {
      // 忽略受限环境下的 sessionStorage 读取异常
    }
    promptedLowBalanceKeysRef.current.add(dedupeKey);
    try {
      window.sessionStorage.setItem(dedupeKey, "1");
    } catch {
      // 忽略受限环境下的 sessionStorage 写入异常
    }
    setLowBalanceOpen(true);
  }, [
    autoPromptLowBalance,
    bootstrap?.account.id,
    bootstrap?.user.id,
    hasBootstrap,
    isAuthenticated,
    session?.user?.id,
  ]);

  const handleQuickGuideOpenChange = useCallback((nextOpen: boolean) => {
    if (nextOpen) {
      setLaunchProject("codex");
    }
    setQuickGuideOpen(nextOpen);
    markQuickGuideSeen();
  }, []);

  useEffect(() => {
    if (!isAuthenticated || !hasBootstrap || initializing) {
      return;
    }
    if (hasSeenQuickGuide()) {
      return;
    }
    if (
      quickGuideOpen ||
      codexTutorialOpen ||
      lowBalanceOpen ||
      topUpOpen ||
      envCheckOpen ||
      modelConfigOpen ||
      desktopZhUnlockOpen ||
      Boolean(restartConfirmApp)
    ) {
      return;
    }

    let cancelled = false;
    let timerId: number | null = null;

    const schedule = (delayMs: number) => {
      timerId = window.setTimeout(() => {
        timerId = null;
        if (cancelled || hasSeenQuickGuide()) {
          return;
        }
        if (hasExternalOpenDialog()) {
          schedule(QUICK_GUIDE_RETRY_DELAY_MS);
          return;
        }
        markQuickGuideSeen();
        setQuickGuideOpen(true);
      }, delayMs);
    };

    schedule(QUICK_GUIDE_AUTO_OPEN_DELAY_MS);

    return () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [
    codexTutorialOpen,
    desktopZhUnlockOpen,
    envCheckOpen,
    hasBootstrap,
    initializing,
    isAuthenticated,
    lowBalanceOpen,
    modelConfigOpen,
    quickGuideOpen,
    restartConfirmApp,
    topUpOpen,
  ]);

  const handleLowBalanceViewNow = useCallback(() => {
    setLowBalanceOpen(false);
    if (lowBalanceTargetSubId !== null) {
      setSelectedSubId(lowBalanceTargetSubId);
    }
    const cardEl = quotaCardRef.current;
    if (cardEl && typeof cardEl.scrollIntoView === "function") {
      cardEl.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    setLowBalanceHighlight(true);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setLowBalanceHighlight(false);
      highlightTimerRef.current = null;
    }, 2800);
    toast.info(t("oioiAccount.lowBalanceLocatedToast"));
  }, [lowBalanceTargetSubId, t]);

  const handleSubscriptionUpdated = useCallback(
    (
      nextSubscription?: OiOiSubscriptionSummary | null,
      nextBalance?: OiOiBalanceSummary | null,
    ) => {
      const prevRemaining = subscriptionRemainingRef.current;
      const immediateRemaining =
        nextSubscription?.hasActive &&
        typeof nextSubscription.remainingUsd === "number"
          ? nextSubscription.remainingUsd
          : nextSubscription?.activeSubscriptions?.[0]?.remainingUsd;
      if (
        prevRemaining !== null &&
        typeof immediateRemaining === "number" &&
        immediateRemaining - prevRemaining >= 0.01
      ) {
        triggerRefillAnimation(immediateRemaining - prevRemaining);
      }
      if (nextSubscription) {
        const currentBootstrap = bootstrapRef.current;
        const ownerKey = resolveSubscriptionOwnerKey(
          currentBootstrap?.account?.oioiUserId,
          currentBootstrap?.user?.id,
          currentBootstrap?.account?.id,
        );
        reconcileKnownSubscriptions(ownerKey, nextSubscription, {
          mode: "absorb",
        });
      }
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
          const prevBootstrap = bootstrapRef.current;
          const mergedAccount = prevBootstrap
            ? mergeAccountSummary(prevBootstrap.account, next.account)
            : next.account;
          const ownerKey = resolveSubscriptionOwnerKey(
            mergedAccount?.oioiUserId,
            prevBootstrap?.user?.id,
            mergedAccount?.id,
          );
          reconcileKnownSubscriptions(ownerKey, next.subscription, {
            mode: "absorb",
          });
          const nextRemaining =
            next.subscription?.hasActive &&
            typeof next.subscription.remainingUsd === "number"
              ? next.subscription.remainingUsd
              : next.subscription?.activeSubscriptions?.[0]?.remainingUsd;
          if (
            prevRemaining !== null &&
            typeof nextRemaining === "number" &&
            nextRemaining - prevRemaining >= 0.01
          ) {
            triggerRefillAnimation(nextRemaining - prevRemaining);
          }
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
          triggerWaterRiseAnimation();
          void loadPlanCatalog(true);
        })
        .catch(() => undefined);
    },
    [
      loadPlanCatalog,
      onUnreadPortalCountChange,
      triggerRefillAnimation,
      triggerWaterRiseAnimation,
    ],
  );

  const handledSubRefreshNonceRef = useRef(subscriptionRefreshNonce);
  useEffect(() => {
    if (
      subscriptionRefreshNonce > 0 &&
      subscriptionRefreshNonce !== handledSubRefreshNonceRef.current
    ) {
      handledSubRefreshNonceRef.current = subscriptionRefreshNonce;
      if (isAuthenticated && hasBootstrap) {
        handleSubscriptionUpdated();
      }
    }
  }, [
    handleSubscriptionUpdated,
    hasBootstrap,
    isAuthenticated,
    subscriptionRefreshNonce,
  ]);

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
        setRestartConfirmDetail(null);
      }
      if (
        res.outcome === "launchedZhVerified" ||
        res.outcome === "launchedZhPending" ||
        res.outcome === "launchedNormal"
      ) {
        onProvidersMutated?.();
      }
      handleDesktopLaunchOutcome(res, t, (appName, detail) => {
        setRestartConfirmApp(appName);
        setRestartConfirmDetail(detail ?? null);
      });
    } catch (err) {
      setRestartConfirmApp(null);
      setRestartConfirmDetail(null);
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
        openCodexRestartReminder({
          summary: t(
            enabled
              ? "oioiAccount.zhUnlockSuccessAndEnabledToast"
              : "oioiAccount.zhUnlockSuccessToast",
          ),
        });
      } catch {
        openCodexRestartReminder({
          summary: t("oioiAccount.zhUnlockSuccessToast"),
        });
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
      openCodexRestartReminder({
        summary: t(
          nextValue
            ? "oioiAccount.zhLaunchEnabledToast"
            : "oioiAccount.zhLaunchDisabledToast",
        ),
      });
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

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await oioiAccountApi.logout();
      clearOiOiAccountPanelSnapshot();
      clearOiOiModelSyncContext();
      setSession({ authenticated: false, origin: originInput, user: null });
      setBootstrap(null);
      setPlansByNewapiId({});
      setSelectedSubId(null);
      setPreviewingExhaustedId(null);
      setStowedPopoverOpen(false);
      setLaunchProject("codex");
      setLowBalanceOpen(false);
      setLowBalanceHighlight(false);
      setQuickGuideOpen(false);
      setCodexTutorialOpen(false);
      setInviteOpen(false);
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

  const oioiUserId =
    (bootstrap?.account.oioiUserId && bootstrap.account.oioiUserId > 0
      ? bootstrap.account.oioiUserId
      : 0) ||
    (bootstrap?.user?.id && bootstrap.user.id > 0 ? bootstrap.user.id : 0) ||
    (session.user?.id && session.user.id > 0 ? session.user.id : 0);
  const loginUsername =
    bootstrap?.user?.username?.trim() || session.user?.username?.trim() || "";
  const newapiUsername = bootstrap?.account.newapiUsername?.trim() || "";

  const resetCopiedHeaderTimer = () => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedHeaderField(null);
      copyTimerRef.current = null;
    }, 2000);
  };

  const handleCopyUserId = async () => {
    const userIdCopyValue = oioiUserId > 0 ? String(oioiUserId) : loginUsername;
    if (!userIdCopyValue) return;
    try {
      await copyText(userIdCopyValue);
      setCopiedHeaderField("userId");
      resetCopiedHeaderTimer();
      toast.success(t("oioiAccount.userIdCopied", { value: userIdCopyValue }));
    } catch {
      toast.error(t("oioiAccount.copyUserIdFailed"));
    }
  };

  const handleCopyManagedUsername = async () => {
    if (!newapiUsername) return;
    try {
      await copyText(newapiUsername);
      setCopiedHeaderField("managedUsername");
      resetCopiedHeaderTimer();
      toast.success(
        t("oioiAccount.managedUsernameCopied", { value: newapiUsername }),
      );
    } catch {
      toast.error(t("oioiAccount.copyManagedUsernameFailed"));
    }
  };

  const isWorkbuddyMode = launchProject === "workbuddy";
  const isExtendedMode = codexAppMode !== "direct";

  return (
    <section className={PANEL_SHELL_CLASS}>
      {/* 1. Top Row: Account Identity, Codex / WorkBuddy Mode Switcher & Secondary Toolbar */}
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-black/[0.06] px-5 py-4 dark:border-white/[0.08] sm:px-6 sm:py-5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#1d1d1f] text-sm font-semibold text-white shadow-xs dark:bg-white dark:text-[#1d1d1f]">
            {initialChar}
            <span
              aria-hidden="true"
              className={cn(
                "absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white dark:border-[#161619]",
                isWorkbuddyMode ? "bg-indigo-500" : "bg-[#10b981]",
              )}
            />
          </div>
          <div className="min-w-0 space-y-0.5">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="truncate text-[15px] font-bold tracking-tight text-[#111111] dark:text-white">
                {displayName}
              </span>
              {isWorkbuddyMode ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200/70 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 dark:border-indigo-500/25 dark:bg-indigo-500/15 dark:text-indigo-300">
                  <Sparkles className="h-3 w-3" strokeWidth={2.1} />
                  <span>{t("oioiAccount.workbuddyReadyBadge")}</span>
                </span>
              ) : (
                <HoverTip content={readyTip || t("oioiAccount.codexReady")}>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                    <Check
                      className="h-3 w-3 text-emerald-600 dark:text-emerald-400"
                      strokeWidth={2.4}
                    />
                    <span>{t("oioiAccount.codexReady")}</span>
                  </span>
                </HoverTip>
              )}
            </div>
            {oioiUserId > 0 || loginUsername || newapiUsername ? (
              <div className="flex min-w-0 flex-wrap items-center gap-1.5 font-mono text-[11px] text-[#86868b]">
                {oioiUserId > 0 || loginUsername ? (
                  <HoverTip content={t("oioiAccount.copyUserIdTip")}>
                    <button
                      type="button"
                      onClick={() => void handleCopyUserId()}
                      className="group inline-flex max-w-full items-center gap-1 rounded-md transition-colors hover:text-[#1d1d1f] dark:hover:text-white"
                    >
                      <span className="truncate">
                        {oioiUserId > 0
                          ? t("oioiAccount.userIdLabel", { id: oioiUserId })
                          : loginUsername}
                      </span>
                      {copiedHeaderField === "userId" ? (
                        <Check className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Copy className="h-3 w-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-70" />
                      )}
                    </button>
                  </HoverTip>
                ) : null}
                {(oioiUserId > 0 || loginUsername) && newapiUsername ? (
                  <span aria-hidden="true" className="select-none opacity-60">
                    ·
                  </span>
                ) : null}
                {newapiUsername ? (
                  <HoverTip content={t("oioiAccount.copyManagedUsernameTip")}>
                    <button
                      type="button"
                      onClick={() => void handleCopyManagedUsername()}
                      className="group inline-flex max-w-full items-center gap-1 rounded-md transition-colors hover:text-[#1d1d1f] dark:hover:text-white"
                    >
                      <span className="truncate">{newapiUsername}</span>
                      {copiedHeaderField === "managedUsername" ? (
                        <Check className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Copy className="h-3 w-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-70" />
                      )}
                    </button>
                  </HoverTip>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>

        {/* Center: 2-Mode Capsule Switcher (Codex / WorkBuddy) */}
        <div
          data-tour="oioi-mode-tabs"
          className="order-3 flex w-full items-center justify-center lg:order-2 lg:w-auto"
        >
          <div
            role="group"
            aria-label={t("oioiAccount.accessModeTabsLabel")}
            className="apple-pill-track inline-flex flex-nowrap items-center gap-1 rounded-full p-1"
          >
            <button
              type="button"
              aria-pressed={!isWorkbuddyMode}
              onClick={() => setLaunchProject("codex")}
              className={cn(
                "inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs transition-all",
                !isWorkbuddyMode
                  ? "bg-white font-semibold text-[#1d1d1f] shadow-sm dark:bg-white/15 dark:text-white"
                  : "font-medium text-[#6e6e73] hover:text-[#1d1d1f] dark:text-[#a1a1a6] dark:hover:text-white",
              )}
            >
              <Plug
                className={cn(
                  "h-3.5 w-3.5 shrink-0",
                  !isWorkbuddyMode && "text-emerald-600 dark:text-emerald-400",
                )}
                strokeWidth={1.9}
                aria-hidden="true"
              />
              <span>{t("oioiAccount.codexAccessMode")}</span>
              {!isWorkbuddyMode ? (
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500"
                />
              ) : null}
            </button>

            <button
              type="button"
              aria-pressed={isWorkbuddyMode}
              onClick={() => setLaunchProject("workbuddy")}
              className={cn(
                "inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs transition-all",
                isWorkbuddyMode
                  ? "bg-white font-semibold text-[#1d1d1f] shadow-sm dark:bg-white/15 dark:text-white"
                  : "font-medium text-[#6e6e73] hover:text-[#1d1d1f] dark:text-[#a1a1a6] dark:hover:text-white",
              )}
            >
              <Sparkles
                className={cn(
                  "h-3.5 w-3.5 shrink-0",
                  isWorkbuddyMode && "text-indigo-600 dark:text-indigo-400",
                )}
                strokeWidth={1.9}
                aria-hidden="true"
              />
              <span>{t("oioiAccount.workbuddyAccessMode")}</span>
              {isWorkbuddyMode ? (
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500"
                />
              ) : null}
            </button>
          </div>
        </div>

        <div className="order-2 flex flex-wrap items-center gap-1 lg:order-3">
          {!IS_AGENT_EDITION ? (
            <button
              type="button"
              className={ACTION_PILL_CLASS}
              onClick={() => void handleOpenHome()}
            >
              <ExternalLink
                className="h-3.5 w-3.5 opacity-70"
                strokeWidth={2}
              />
              <span>{t("oioiAccount.enterHome")}</span>
            </button>
          ) : null}

          {!bootstrap ? (
            <>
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

              <button
                type="button"
                onClick={() => void loadBootstrap(false)}
                disabled={syncing}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[#515154] transition-all hover:bg-black/[0.04] hover:text-[#1d1d1f] disabled:pointer-events-none disabled:opacity-50 dark:text-[#a1a1a6] dark:hover:bg-white/[0.08] dark:hover:text-white"
              >
                <RefreshCw
                  className={cn(
                    "h-3.5 w-3.5 opacity-75",
                    syncing && "animate-spin",
                  )}
                  strokeWidth={2}
                />
                <span>{t("oioiAccount.resync")}</span>
              </button>
            </>
          ) : null}

          <button
            type="button"
            onClick={() => void handleLogout()}
            disabled={loggingOut}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[#515154] transition-all hover:bg-rose-500/[0.08] hover:text-rose-600 disabled:pointer-events-none disabled:opacity-50 dark:text-[#a1a1a6] dark:hover:bg-rose-500/[0.12] dark:hover:text-rose-400"
          >
            <LogOut className="h-3.5 w-3.5 opacity-80" strokeWidth={2} />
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
            const {
              sub,
              hasSub,
              subUnavailable,
              availableSubs,
              availablePlanItems,
              hasUnlimitedActivePlan,
              stackedRemainingUsd,
              exhaustedSubs,
              stowedEntries,
              activeItem,
              isViewingExhausted,
              resolved,
            } = subscriptionView;

            const showPlanSwitcher = Boolean(
              hasSub &&
                (availableSubs.length > 1 ||
                  (availableSubs.length >= 1 && exhaustedSubs.length > 0)) &&
                activeItem,
            );
            const planTabEntries = availablePlanItems.map((entry) => ({
              id: entry.item.id,
              label: entry.tabLabel,
            }));
            const activeTabId =
              activeItem && !isViewingExhausted ? activeItem.id : null;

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

            const singleRemainPct = resolved ? resolved.totalPct : 0;
            const singleInLiquid =
              singleRemainPct >= QUOTA_WATER_BOTTOM_TEXT_IN_LIQUID_PCT;
            const singleTopInLiquid =
              singleRemainPct >= QUOTA_WATER_TOP_TEXT_IN_LIQUID_PCT;
            const singleIsLow = Boolean(
              resolved && resolved.totalCapUsd > 0 && singleRemainPct < 20,
            );

            const weeklyAvailPct = resolved ? resolved.weeklyPct : 0;
            const weeklyInLiquid =
              weeklyAvailPct >= QUOTA_WATER_BOTTOM_TEXT_IN_LIQUID_PCT;
            const weeklyTopInLiquid =
              weeklyAvailPct >= QUOTA_WATER_TOP_TEXT_IN_LIQUID_PCT;
            const weeklyIsLow = Boolean(
              resolved && resolved.weeklyTotalUsd > 0 && weeklyAvailPct < 20,
            );
            const weeklyUsedUsd = resolved
              ? Math.max(
                  0,
                  resolved.weeklyTotalUsd - resolved.weeklyRemainingUsd,
                )
              : 0;

            const totalAvailPct = resolved ? resolved.totalPct : 0;
            const totalInLiquid =
              totalAvailPct >= QUOTA_WATER_BOTTOM_TEXT_IN_LIQUID_PCT;
            const totalTopInLiquid =
              totalAvailPct >= QUOTA_WATER_TOP_TEXT_IN_LIQUID_PCT;
            const totalIsLow = Boolean(
              resolved && resolved.totalCapUsd > 0 && totalAvailPct < 20,
            );
            const totalUsedDisplay = resolved
              ? Math.max(0, resolved.totalCapUsd - resolved.totalRemainingUsd)
              : 0;
            const singleShowLowCta = singleIsLow && singleRemainPct > 0;
            const renderLowQuotaStackCta = (
              variant: "single" | "weekly" | "total",
            ) => {
              const isDual = variant !== "single";
              return (
                <div className="flex justify-center">
                  <button
                    type="button"
                    data-testid={
                      variant === "single"
                        ? "low-quota-stack-cta"
                        : `low-quota-stack-cta-${variant}`
                    }
                    onClick={(event) => {
                      event.stopPropagation();
                      setTopUpOpen(true);
                    }}
                    className={cn(
                      "group inline-flex max-w-full cursor-pointer items-center justify-center gap-1.5 rounded-full bg-gradient-to-r from-red-500 to-orange-500 font-semibold text-white shadow-[0_6px_16px_-6px_rgba(239,68,68,0.65)] transition-all duration-150 hover:-translate-y-[1px] hover:from-red-600 hover:to-orange-600 hover:shadow-[0_8px_20px_-6px_rgba(239,68,68,0.75)] active:translate-y-0 active:scale-[0.98]",
                      isDual ? "px-3 py-1 text-[11px]" : "px-4 py-1.5 text-xs",
                    )}
                  >
                    <Crown
                      className={cn(
                        "shrink-0",
                        isDual ? "h-3 w-3" : "h-3.5 w-3.5",
                      )}
                      strokeWidth={2.2}
                    />
                    <span className="truncate">
                      {IS_AGENT_EDITION
                        ? t("oioiAccount.lowQuotaStackCtaAgent")
                        : t("oioiAccount.lowQuotaStackCta")}
                    </span>
                    <ArrowRight
                      className={cn(
                        "shrink-0 opacity-90 transition-transform duration-150 group-hover:translate-x-0.5",
                        isDual ? "h-3 w-3" : "h-3.5 w-3.5",
                      )}
                      strokeWidth={2.2}
                    />
                  </button>
                </div>
              );
            };

            return (
              <div
                id="oioi-quota-card"
                data-tour="oioi-quota-card"
                ref={quotaCardRef}
                className={cn(
                  BENTO_CARD_CLASS,
                  "relative flex min-w-0 flex-col justify-between gap-4 transition-all lg:col-span-7",
                  lowBalanceHighlight && "quota-card-highlight",
                )}
              >
                <button
                  type="button"
                  onClick={() => {
                    setActivePlansPopoverOpen(false);
                    void loadBootstrap(false);
                  }}
                  disabled={syncing || refreshingStatus}
                  title={t("oioiAccount.refreshStatusTip")}
                  className="absolute right-5 top-5 z-20 inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs font-medium text-[#515154] transition-all hover:bg-black/[0.04] hover:text-[#1d1d1f] disabled:pointer-events-none disabled:opacity-50 dark:text-[#a1a1a6] dark:hover:bg-white/[0.08] dark:hover:text-white sm:right-6 sm:top-6"
                >
                  <RefreshCw
                    className={cn(
                      "h-3.5 w-3.5 opacity-75",
                      (syncing || refreshingStatus) && "animate-spin",
                    )}
                    strokeWidth={2}
                  />
                  <span>{t("oioiAccount.resync")}</span>
                </button>

                {/* Card Header: Single Row (Title + Count Dropdown + Inline Switcher, reserving space for pinned Refresh) */}
                <div className="relative flex min-h-8 min-w-0 shrink-0 items-center pr-[84px] sm:pr-[92px]">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <div className="flex min-w-0 shrink-0 items-center gap-2.5">
                      <span
                        className={cn(
                          "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg",
                          hasSub && !isViewingExhausted
                            ? "bg-amber-400/15 text-amber-500"
                            : "bg-zinc-200/70 text-zinc-500 dark:bg-white/10 dark:text-zinc-400",
                        )}
                      >
                        <Crown className="h-4 w-4" strokeWidth={2} />
                      </span>
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className={cn(
                            "truncate text-base font-semibold tracking-[-0.015em] text-[#1d1d1f] dark:text-white",
                            showPlanSwitcher &&
                              "max-w-[120px] sm:max-w-[150px]",
                          )}
                        >
                          {hasSub && activeItem
                            ? activeItem.planTitle ||
                              t("oioiAccount.activeSubscriptionFallback")
                            : subUnavailable
                              ? t("oioiAccount.subscriptionUnavailable")
                              : t("oioiAccount.currentSubscription")}
                        </span>
                        {hasSub && availableSubs.length > 1 ? (
                          <PopoverPrimitive.Root
                            open={activePlansPopoverOpen}
                            onOpenChange={(nextOpen) => {
                              if (nextOpen) {
                                setStowedPopoverOpen(false);
                              }
                              setActivePlansPopoverOpen(nextOpen);
                            }}
                          >
                            <PopoverPrimitive.Trigger asChild>
                              <button
                                type="button"
                                title={t("oioiAccount.activePlansToggleTip")}
                                className={cn(
                                  "inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors",
                                  activePlansPopoverOpen
                                    ? "bg-black/[0.08] text-[#1d1d1f] dark:bg-white/[0.16] dark:text-white"
                                    : "bg-black/[0.04] text-[#6e6e73] hover:bg-black/[0.07] hover:text-[#1d1d1f] dark:bg-white/[0.08] dark:text-[#a1a1a6] dark:hover:bg-white/[0.14] dark:hover:text-white",
                                )}
                              >
                                <span>
                                  {t("oioiAccount.activePlanCount", {
                                    count: availableSubs.length,
                                  })}
                                </span>
                                <ChevronDown
                                  className={cn(
                                    "h-3 w-3 opacity-75 transition-transform duration-200",
                                    activePlansPopoverOpen && "rotate-180",
                                  )}
                                  strokeWidth={2.2}
                                  aria-hidden="true"
                                />
                              </button>
                            </PopoverPrimitive.Trigger>
                            <PopoverPrimitive.Portal>
                              <PopoverPrimitive.Content
                                data-testid="active-plans-popover"
                                side="bottom"
                                align="start"
                                sideOffset={8}
                                collisionPadding={12}
                                avoidCollisions
                                onOpenAutoFocus={(event) =>
                                  event.preventDefault()
                                }
                                className="stowed-popover-animate z-[100] w-[min(calc(100vw-24px),340px)] overflow-hidden rounded-[20px] border border-black/[0.08] bg-white/95 shadow-[0_18px_46px_rgba(15,23,42,0.16)] backdrop-blur-xl outline-none dark:border-white/10 dark:bg-[#1a1f2c]/95"
                              >
                                <div className="flex items-start justify-between gap-2 border-b border-black/[0.05] px-4 py-3 dark:border-white/[0.07]">
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="text-xs font-bold text-[#111827] dark:text-white">
                                        {t(
                                          "oioiAccount.activePlansPopoverTitle",
                                        )}
                                      </span>
                                      <span className="rounded-full bg-amber-400/15 px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none text-amber-700 dark:bg-amber-400/20 dark:text-amber-300">
                                        {availablePlanItems.length}
                                      </span>
                                      <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                                        {t(
                                          "oioiAccount.activePlansTotalRemaining",
                                          {
                                            value: hasUnlimitedActivePlan
                                              ? "∞"
                                              : formatShortQuotaUsd(
                                                  stackedRemainingUsd,
                                                ),
                                          },
                                        )}
                                      </span>
                                    </div>
                                    <p className="mt-1 text-[11px] text-[#6e6e73] dark:text-[#a1a1a6]">
                                      {t("oioiAccount.activePlansPopoverDesc")}
                                    </p>
                                  </div>
                                  <button
                                    type="button"
                                    aria-label={t("common.close")}
                                    onClick={() =>
                                      setActivePlansPopoverOpen(false)
                                    }
                                    className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#86868b] transition-colors hover:bg-black/[0.05] hover:text-[#1d1d1f] dark:hover:bg-white/[0.1] dark:hover:text-white"
                                  >
                                    <X
                                      className="h-3.5 w-3.5"
                                      strokeWidth={2}
                                    />
                                  </button>
                                </div>

                                <div
                                  role="listbox"
                                  aria-label={t(
                                    "oioiAccount.activePlansPopoverTitle",
                                  )}
                                  className="max-h-[min(320px,calc(var(--radix-popover-content-available-height,420px)-88px))] space-y-1.5 overflow-y-auto p-2.5"
                                >
                                  {availablePlanItems.map(
                                    ({
                                      item,
                                      tabLabel,
                                      resolved: itemQuota,
                                    }) => {
                                      const isSelected =
                                        !isViewingExhausted &&
                                        activeItem?.id === item.id;
                                      const isItemLow =
                                        (!itemQuota.unlimitedTotal &&
                                          itemQuota.totalCapUsd > 0 &&
                                          itemQuota.totalPct < 20) ||
                                        (itemQuota.hasWeeklyLimit &&
                                          itemQuota.weeklyTotalUsd > 0 &&
                                          itemQuota.weeklyPct < 20);
                                      const progressPct =
                                        itemQuota.unlimitedTotal
                                          ? 100
                                          : Math.max(
                                              0,
                                              Math.min(100, itemQuota.totalPct),
                                            );
                                      return (
                                        <button
                                          key={item.id}
                                          type="button"
                                          role="option"
                                          aria-selected={isSelected}
                                          onClick={() =>
                                            handleSelectActiveSub(item.id)
                                          }
                                          className={cn(
                                            "w-full cursor-pointer rounded-2xl border p-2.5 text-left transition-colors",
                                            isSelected
                                              ? "border-emerald-400/50 bg-emerald-50/70 dark:border-emerald-400/35 dark:bg-emerald-500/[0.1]"
                                              : "border-black/[0.05] bg-[#f8f9fc] hover:border-black/[0.1] hover:bg-black/[0.03] dark:border-white/[0.07] dark:bg-[#131722] dark:hover:border-white/[0.14] dark:hover:bg-white/[0.06]",
                                          )}
                                        >
                                          <div className="flex items-center justify-between gap-2">
                                            <div className="flex min-w-0 items-center gap-1.5">
                                              {isSelected ? (
                                                <Check
                                                  className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                                                  strokeWidth={2.5}
                                                />
                                              ) : (
                                                <span
                                                  className={cn(
                                                    "h-1.5 w-1.5 shrink-0 rounded-full",
                                                    isItemLow
                                                      ? "bg-red-400"
                                                      : "bg-emerald-400",
                                                  )}
                                                />
                                              )}
                                              <span className="truncate text-xs font-semibold text-[#1d1d1f] dark:text-white">
                                                {tabLabel}
                                              </span>
                                              {isSelected ? (
                                                <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium leading-none text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                                                  {t(
                                                    "oioiAccount.activePlanCurrentBadge",
                                                  )}
                                                </span>
                                              ) : null}
                                            </div>
                                            <span className="shrink-0 whitespace-nowrap text-[10px] font-medium text-[#64748b] dark:text-slate-400">
                                              {formatRemainingDays(
                                                item.endTime,
                                                nowUnixSeconds,
                                                uiLang,
                                              )}
                                            </span>
                                          </div>

                                          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/10">
                                            <div
                                              className={cn(
                                                "h-full rounded-full transition-all",
                                                isItemLow
                                                  ? "bg-red-400"
                                                  : "bg-emerald-500",
                                              )}
                                              style={{
                                                width: `${progressPct}%`,
                                              }}
                                            />
                                          </div>

                                          <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[10px] tabular-nums">
                                            <span className="truncate text-[#515154] dark:text-slate-300">
                                              {itemQuota.unlimitedTotal
                                                ? t(
                                                    "oioiAccount.unlimitedQuota",
                                                  )
                                                : `${formatShortQuotaUsd(itemQuota.totalRemainingUsd)} / ${formatShortQuotaUsd(itemQuota.totalCapUsd)}`}
                                            </span>
                                            <div className="flex shrink-0 items-center gap-1.5">
                                              {itemQuota.hasWeeklyLimit ? (
                                                <span className="text-[#2563eb] dark:text-blue-300">
                                                  {t(
                                                    "oioiAccount.activePlanWeeklyLeft",
                                                    {
                                                      value:
                                                        formatShortQuotaUsd(
                                                          itemQuota.weeklyRemainingUsd,
                                                        ),
                                                    },
                                                  )}
                                                </span>
                                              ) : null}
                                              <span
                                                className={cn(
                                                  "font-semibold",
                                                  isItemLow
                                                    ? "text-red-500 dark:text-red-400"
                                                    : "text-emerald-600 dark:text-emerald-400",
                                                )}
                                              >
                                                {itemQuota.unlimitedTotal
                                                  ? "∞"
                                                  : formatQuotaPercent(
                                                      itemQuota.totalPct,
                                                    )}
                                              </span>
                                            </div>
                                          </div>
                                        </button>
                                      );
                                    },
                                  )}
                                </div>
                              </PopoverPrimitive.Content>
                            </PopoverPrimitive.Portal>
                          </PopoverPrimitive.Root>
                        ) : hasSub && exhaustedSubs.length > 0 ? (
                          <span className="shrink-0 whitespace-nowrap rounded-full bg-black/[0.04] px-2 py-0.5 text-[11px] font-medium text-[#6e6e73] dark:bg-white/[0.08] dark:text-[#a1a1a6]">
                            {t("oioiAccount.activePlanCount", {
                              count: availableSubs.length,
                            })}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {showPlanSwitcher ? (
                      <OiOiPlanTabsRail
                        items={planTabEntries}
                        activeId={activeTabId}
                        ariaLabel={t("oioiAccount.activePlansTabList")}
                        scrollPrevLabel={t("oioiAccount.scrollPlansPrev")}
                        scrollNextLabel={t("oioiAccount.scrollPlansNext")}
                        compactInline
                        onSelect={handleSelectActiveSub}
                      />
                    ) : null}
                  </div>
                </div>

                {/* Inner Quota Display Area */}
                {hasSub && activeItem && resolved ? (
                  resolved.hasWeeklyLimit ? (
                    <div
                      data-quota-layout="dual"
                      className="mt-4 grid flex-1 grid-cols-1 gap-3.5 sm:grid-cols-2"
                    >
                      {/* 周限额：毛玻璃白底 + 蓝紫极简扁平气泡水位（低于 20% 自动变红） */}
                      <div
                        onClick={(event) =>
                          handleWaterTankClick(event, "weekly", weeklyAvailPct)
                        }
                        className={cn(
                          "apple-inner-card relative flex min-h-[158px] select-none flex-col justify-between overflow-hidden rounded-2xl p-4 sm:p-5",
                          weeklyAvailPct > 0 && "cursor-pointer",
                          refillAmountUsd !== null && "quota-refill-glow",
                        )}
                      >
                        <OiOiQuotaWaterLayer
                          availablePct={weeklyAvailPct}
                          theme="blue"
                          compact
                          barId="weekly"
                          refilling={refillAmountUsd !== null}
                          animationCycle={waterAnimCycle}
                          burstRequest={waterBurstByBar.weekly}
                        />
                        <div
                          className={cn(
                            "relative z-10 flex h-full flex-col justify-between",
                            weeklyIsLow ? "gap-2" : "gap-4",
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span
                                className={cn(
                                  "truncate text-[13px] font-semibold",
                                  weeklyTopInLiquid
                                    ? "text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.18)]"
                                    : "text-zinc-900 dark:text-white",
                                )}
                              >
                                {t("oioiAccount.weeklyLimitLabel")}
                              </span>
                              <span
                                className={cn(
                                  "shrink-0 rounded px-1.5 py-0.5 text-[10px]",
                                  weeklyIsLow
                                    ? "border border-red-200/80 bg-red-50 font-medium text-red-600 dark:border-red-500/30 dark:bg-red-500/20 dark:text-red-300"
                                    : weeklyTopInLiquid
                                      ? "border border-white/25 bg-white/20 font-medium text-white backdrop-blur-[2px]"
                                      : "bg-black/[0.05] text-zinc-500 dark:bg-white/10 dark:text-zinc-300",
                                )}
                              >
                                {weeklyIsLow
                                  ? t("oioiAccount.weeklyLowBadge")
                                  : t("oioiAccount.weeklyRefreshBadge")}
                              </span>
                            </div>
                          </div>

                          {weeklyIsLow
                            ? renderLowQuotaStackCta("weekly")
                            : null}

                          <div
                            className={cn(
                              "flex items-end justify-between gap-2",
                              !weeklyInLiquid && "pb-4",
                            )}
                          >
                            <div
                              className={cn(
                                "min-w-0 font-mono tabular-nums",
                                weeklyInLiquid &&
                                  "drop-shadow-[0_1px_3px_rgba(0,0,0,0.2)]",
                              )}
                            >
                              <div className="flex flex-wrap items-baseline gap-1">
                                <span
                                  className={cn(
                                    "text-xl font-bold",
                                    weeklyInLiquid
                                      ? "text-white"
                                      : "text-zinc-950 dark:text-white",
                                  )}
                                >
                                  {formatShortQuotaUsd(
                                    resolved.weeklyRemainingUsd,
                                  )}
                                </span>
                                <span
                                  className={cn(
                                    "text-[11px]",
                                    weeklyInLiquid
                                      ? "text-white/85"
                                      : "text-zinc-400 dark:text-zinc-400",
                                  )}
                                >
                                  /{" "}
                                  {formatShortQuotaUsd(resolved.weeklyTotalUsd)}
                                </span>
                              </div>
                              <div
                                className={cn(
                                  "mt-1 text-[11px]",
                                  weeklyInLiquid
                                    ? "text-white/85"
                                    : "text-zinc-400 dark:text-zinc-400",
                                )}
                              >
                                {t("oioiAccount.usedQuota", {
                                  value: formatShortQuotaUsd(weeklyUsedUsd),
                                })}
                              </div>
                            </div>

                            <span
                              className={cn(
                                "shrink-0 text-3xl font-bold leading-none tracking-tight tabular-nums",
                                weeklyInLiquid
                                  ? "text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.2)]"
                                  : weeklyIsLow
                                    ? "text-red-500 dark:text-red-400"
                                    : "text-[#2563eb] dark:text-blue-400",
                              )}
                            >
                              {formatQuotaPercent(weeklyAvailPct)}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* 总额度：毛玻璃白底 + 青绿极简扁平气泡水位（低于 20% 自动变红） */}
                      <div
                        onClick={(event) =>
                          handleWaterTankClick(event, "total", totalAvailPct)
                        }
                        className={cn(
                          "apple-inner-card relative flex min-h-[158px] select-none flex-col justify-between overflow-hidden rounded-2xl p-4 sm:p-5",
                          totalAvailPct > 0 && "cursor-pointer",
                          refillAmountUsd !== null && "quota-refill-glow",
                        )}
                      >
                        <OiOiQuotaWaterLayer
                          availablePct={totalAvailPct}
                          theme="emerald"
                          compact
                          barId="total"
                          refilling={refillAmountUsd !== null}
                          animationCycle={waterAnimCycle}
                          burstRequest={waterBurstByBar.total}
                        />
                        {refillAmountUsd !== null ? (
                          <span className="refill-float-badge pointer-events-none absolute right-4 top-3.5 z-20 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-0.5 font-mono text-xs font-bold text-emerald-700 shadow-xs dark:bg-emerald-400/20 dark:text-emerald-200">
                            +{formatShortQuotaUsd(refillAmountUsd)}
                          </span>
                        ) : null}
                        <div
                          className={cn(
                            "relative z-10 flex h-full flex-col justify-between",
                            totalIsLow ? "gap-2" : "gap-4",
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span
                                className={cn(
                                  "truncate text-[13px] font-semibold",
                                  totalTopInLiquid
                                    ? "text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.18)]"
                                    : "text-zinc-900 dark:text-white",
                                )}
                              >
                                {t("oioiAccount.totalQuotaLabel")}
                              </span>
                              {totalIsLow ? (
                                <button
                                  type="button"
                                  onClick={() => setLowBalanceOpen(true)}
                                  className="shrink-0 rounded-full border border-red-200/80 bg-red-50 px-2 py-0.5 text-[10px] font-medium text-red-600 transition-colors hover:bg-red-100 dark:border-red-500/30 dark:bg-red-500/20 dark:text-red-300"
                                >
                                  {t("oioiAccount.quotaLowBadge")}
                                </button>
                              ) : (
                                <span
                                  className={cn(
                                    "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium",
                                    totalTopInLiquid
                                      ? "border border-white/25 bg-white/20 text-white backdrop-blur-[2px]"
                                      : "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-300",
                                  )}
                                >
                                  {t("oioiAccount.quotaSufficientBadge")}
                                </span>
                              )}
                            </div>
                          </div>

                          {totalIsLow ? renderLowQuotaStackCta("total") : null}

                          <div
                            className={cn(
                              "flex items-end justify-between gap-2",
                              !totalInLiquid && "pb-4",
                            )}
                          >
                            <div
                              className={cn(
                                "min-w-0 font-mono tabular-nums",
                                totalInLiquid &&
                                  "drop-shadow-[0_1px_3px_rgba(0,0,0,0.2)]",
                              )}
                            >
                              <div className="flex flex-wrap items-baseline gap-1">
                                <span
                                  className={cn(
                                    "text-xl font-bold",
                                    totalInLiquid
                                      ? "text-white"
                                      : "text-zinc-950 dark:text-white",
                                  )}
                                >
                                  {formatShortQuotaUsd(
                                    resolved.totalRemainingUsd,
                                  )}
                                </span>
                                <span
                                  className={cn(
                                    "text-[11px]",
                                    totalInLiquid
                                      ? "text-white/85"
                                      : "text-zinc-400 dark:text-zinc-400",
                                  )}
                                >
                                  / {formatShortQuotaUsd(resolved.totalCapUsd)}
                                </span>
                              </div>
                              <div
                                className={cn(
                                  "mt-1 text-[11px]",
                                  totalInLiquid
                                    ? "text-white/85"
                                    : "text-zinc-400 dark:text-zinc-400",
                                )}
                              >
                                {t("oioiAccount.usedQuota", {
                                  value: formatShortQuotaUsd(totalUsedDisplay),
                                })}
                              </div>
                            </div>

                            <span
                              className={cn(
                                "shrink-0 text-3xl font-bold leading-none tracking-tight tabular-nums",
                                totalInLiquid
                                  ? "text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.2)]"
                                  : totalIsLow
                                    ? "text-red-500 dark:text-red-400"
                                    : "text-[#059669] dark:text-emerald-400",
                              )}
                            >
                              {formatQuotaPercent(totalAvailPct)}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : resolved.unlimitedTotal ? (
                    <div
                      data-quota-layout="unlimited"
                      onClick={(event) =>
                        handleWaterTankClick(event, "total", 100)
                      }
                      className="apple-inner-card relative mt-4 flex min-h-[168px] flex-1 cursor-pointer select-none flex-col justify-between overflow-hidden rounded-2xl p-5 sm:p-6"
                    >
                      <OiOiQuotaWaterLayer
                        availablePct={100}
                        theme="emerald"
                        barId="total"
                        animationCycle={waterAnimCycle}
                        burstRequest={waterBurstByBar.total}
                      />
                      <div className="relative z-10 flex h-full flex-col justify-between gap-6">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-semibold text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.18)]">
                            {t("oioiAccount.totalQuotaLabel")}
                          </span>
                          <span className="rounded-full border border-white/25 bg-white/20 px-2.5 py-0.5 font-mono text-xs text-white tabular-nums backdrop-blur-[2px]">
                            {t("oioiAccount.usedQuota", {
                              value: formatShortQuotaUsd(resolved.usedUsd),
                            })}
                          </span>
                        </div>
                        <div className="flex items-end justify-between gap-3">
                          <div className="text-2xl font-bold leading-none tracking-tight text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.18)] sm:text-[30px]">
                            {t("oioiAccount.unlimitedQuota")}
                          </div>
                          <span className="text-4xl font-bold leading-none tracking-tight text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.18)] sm:text-[44px]">
                            ∞
                          </span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div
                      data-quota-layout="single"
                      onClick={(event) =>
                        handleWaterTankClick(event, "total", singleRemainPct)
                      }
                      className={cn(
                        "apple-inner-card relative mt-4 flex min-h-[168px] flex-1 select-none flex-col justify-between overflow-hidden rounded-2xl p-5 transition-all sm:p-6",
                        singleRemainPct > 0 && "cursor-pointer",
                        refillAmountUsd !== null && "quota-refill-glow",
                      )}
                    >
                      <OiOiQuotaWaterLayer
                        availablePct={singleRemainPct}
                        theme="emerald"
                        barId="total"
                        refilling={refillAmountUsd !== null}
                        animationCycle={waterAnimCycle}
                        burstRequest={waterBurstByBar.total}
                      />
                      {singleRemainPct <= 0 ? (
                        <div className="empty-tank-pattern pointer-events-none absolute inset-0 z-[15] flex items-center justify-center px-4">
                          <div className="pointer-events-auto -mt-1 flex flex-col items-center gap-2.5 text-center">
                            <span className="rounded-full border border-black/[0.06] bg-white/85 px-3 py-1 text-[11px] font-medium text-[#475569] shadow-sm backdrop-blur-sm dark:border-white/10 dark:bg-[#1e2432]/85 dark:text-slate-300">
                              {t("oioiAccount.emptyTankDepletedHint")}
                            </span>
                            <div className="flex flex-wrap items-center justify-center gap-2">
                              {availableSubs.length > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPreviewingExhaustedId(null);
                                    setSelectedSubId(availableSubs[0].id);
                                    triggerAllBarsBubbleBurst(5);
                                  }}
                                  className="cursor-pointer rounded-full border border-black/10 bg-white px-3 py-1.5 text-[11px] font-semibold text-[#1f2937] shadow-sm transition-colors hover:bg-gray-50 dark:border-white/15 dark:bg-white/15 dark:text-white dark:hover:bg-white/20"
                                >
                                  {t("oioiAccount.emptyTankReturnAvailable")}
                                </button>
                              ) : null}
                              <button
                                type="button"
                                onClick={() => setTopUpOpen(true)}
                                className="cursor-pointer rounded-full bg-[#141417] px-3.5 py-1.5 text-[11px] font-bold text-white shadow-sm transition-opacity hover:opacity-90 dark:bg-white dark:text-[#141417]"
                              >
                                {IS_AGENT_EDITION
                                  ? t("oioiAccount.redeemCodeButton")
                                  : t("oioiAccount.emptyTankRenewCta")}
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : null}
                      {refillAmountUsd !== null ? (
                        <span className="refill-float-badge pointer-events-none absolute right-4 top-3.5 z-20 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-0.5 font-mono text-xs font-bold text-emerald-700 shadow-xs dark:bg-emerald-400/20 dark:text-emerald-200">
                          +{formatShortQuotaUsd(refillAmountUsd)}
                        </span>
                      ) : null}
                      <div
                        className={cn(
                          "relative z-10 flex h-full flex-col justify-between",
                          singleShowLowCta ? "gap-3" : "gap-6",
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={cn(
                                "text-[13px] font-semibold",
                                singleTopInLiquid
                                  ? "text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.18)]"
                                  : "text-[#525252] dark:text-zinc-300",
                              )}
                            >
                              {t("oioiAccount.totalQuotaLabel")}
                            </span>
                            {singleIsLow ? (
                              <button
                                type="button"
                                onClick={() => setLowBalanceOpen(true)}
                                className="rounded-full border border-red-200/80 bg-red-50 px-2 py-0.5 text-[10px] font-medium text-red-600 transition-colors hover:bg-red-100 dark:border-red-500/30 dark:bg-red-500/20 dark:text-red-300"
                              >
                                {t("oioiAccount.quotaLowBadge")}
                              </button>
                            ) : null}
                          </div>
                          <span
                            className={cn(
                              "rounded-full px-2.5 py-0.5 font-mono text-xs tabular-nums",
                              singleTopInLiquid
                                ? "border border-white/25 bg-white/20 text-white backdrop-blur-[2px]"
                                : "bg-black/[0.04] text-[#666] dark:bg-white/10 dark:text-zinc-300",
                            )}
                          >
                            {t("oioiAccount.usedQuota", {
                              value: formatShortQuotaUsd(resolved.usedUsd),
                            })}
                          </span>
                        </div>

                        {singleShowLowCta
                          ? renderLowQuotaStackCta("single")
                          : null}

                        <div
                          className={cn(
                            "flex flex-wrap items-end justify-between gap-3",
                            !singleInLiquid && "pb-4",
                          )}
                        >
                          <div
                            className={cn(
                              "flex flex-wrap items-baseline gap-1.5 font-mono tabular-nums",
                              singleInLiquid &&
                                "drop-shadow-[0_1px_3px_rgba(0,0,0,0.18)]",
                            )}
                          >
                            <span
                              className={cn(
                                "text-3xl font-bold leading-none tracking-tight sm:text-[34px]",
                                singleInLiquid
                                  ? "text-white"
                                  : "text-zinc-950 dark:text-white",
                              )}
                            >
                              {formatShortQuotaUsd(resolved.totalRemainingUsd)}
                            </span>
                            <span
                              className={cn(
                                "text-sm font-medium",
                                singleInLiquid
                                  ? "text-white/85"
                                  : "text-zinc-400 dark:text-zinc-400",
                              )}
                            >
                              / {formatShortQuotaUsd(resolved.totalCapUsd)}
                            </span>
                          </div>

                          <span
                            className={cn(
                              "text-4xl font-bold leading-none tracking-tight tabular-nums sm:text-[46px]",
                              singleInLiquid
                                ? "text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.18)]"
                                : singleIsLow
                                  ? "text-red-500 dark:text-red-400"
                                  : "text-[#059669] dark:text-emerald-400",
                            )}
                          >
                            {formatQuotaPercent(singleRemainPct)}
                          </span>
                        </div>
                      </div>
                    </div>
                  )
                ) : (
                  <div
                    data-quota-layout={quotaLayout}
                    className="relative mt-4 flex flex-1 flex-col justify-center overflow-hidden rounded-xl border border-zinc-200/70 bg-gradient-to-b from-amber-50/60 via-white to-white px-6 py-8 text-center shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-white/[0.08] dark:from-amber-500/[0.07] dark:via-[#141414] dark:to-[#141414] dark:shadow-none"
                  >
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
                  </div>
                )}

                {/* Card Footer: Remaining Days + Weekly Reset Countdown / Expiry + Persistent Inactive/Expired Drawer */}
                <div className="relative flex shrink-0 flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[#86868b]">
                  {hasSub ? (
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <HoverTip content={tipParts.join(" · ")}>
                        <button
                          type="button"
                          onClick={() => void refreshStatus(false)}
                          disabled={refreshingStatus || syncing}
                          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full bg-black/[0.04] px-2 py-0.5 font-medium text-[#515154] transition-colors hover:bg-black/[0.07] disabled:opacity-50 dark:bg-white/[0.07] dark:text-[#d2d2d7] dark:hover:bg-white/[0.12]"
                        >
                          {refreshingStatus ? (
                            <RefreshCw className="h-3 w-3 animate-spin opacity-75" />
                          ) : (
                            <Clock className="h-3 w-3 opacity-75" />
                          )}
                          <span>
                            {formatRemainingDays(
                              activeEndTime,
                              nowUnixSeconds,
                              uiLang,
                            )}
                          </span>
                        </button>
                      </HoverTip>

                      {resolved &&
                      ((resolved.hasWeeklyLimit && countdownNode) ||
                        (!resolved.hasWeeklyLimit && endDateText)) ? (
                        <span aria-hidden="true" className="opacity-30">
                          ·
                        </span>
                      ) : null}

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
                          <div className="inline-flex max-w-full items-center gap-1 truncate">
                            <span>{t("oioiAccount.expiresAtPrefix")}</span>
                            <span className="font-mono text-[#515154] tabular-nums dark:text-[#d2d2d7]">
                              {endDateText}
                            </span>
                          </div>
                        ) : null
                      ) : null}
                    </div>
                  ) : (
                    <div />
                  )}

                  <PopoverPrimitive.Root
                    open={stowedPopoverOpen}
                    onOpenChange={(nextOpen) => {
                      if (nextOpen) {
                        setActivePlansPopoverOpen(false);
                      }
                      setStowedPopoverOpen(nextOpen);
                    }}
                  >
                    <PopoverPrimitive.Trigger asChild>
                      <button
                        type="button"
                        className="ml-auto inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border border-black/[0.06] bg-[#f3f4f6] px-2.5 py-1 text-[11px] font-medium text-[#52525b] transition-all hover:bg-[#e5e7eb]/80 dark:border-white/[0.08] dark:bg-white/[0.07] dark:text-gray-300 dark:hover:bg-white/[0.12]"
                      >
                        <Archive
                          className="h-3.5 w-3.5 text-[#6b7280] dark:text-gray-400"
                          strokeWidth={1.9}
                          aria-hidden="true"
                        />
                        <span>{t("oioiAccount.stowedExhaustedButton")}</span>
                        {stowedEntries.length > 0 ? (
                          <span className="rounded-full bg-black/[0.07] px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none text-[#374151] dark:bg-white/15 dark:text-white">
                            {stowedEntries.length}
                          </span>
                        ) : null}
                        <ChevronDown
                          className={cn(
                            "h-3 w-3 text-gray-400 transition-transform duration-200",
                            stowedPopoverOpen && "rotate-180",
                          )}
                          strokeWidth={2.2}
                          aria-hidden="true"
                        />
                      </button>
                    </PopoverPrimitive.Trigger>
                    <PopoverPrimitive.Portal>
                      <PopoverPrimitive.Content
                        data-testid="stowed-plans-popover"
                        side="top"
                        align="end"
                        sideOffset={8}
                        collisionPadding={12}
                        avoidCollisions
                        onOpenAutoFocus={(event) => event.preventDefault()}
                        className="stowed-popover-animate z-[100] w-[min(calc(100vw-24px),360px)] overflow-hidden rounded-[20px] border border-black/[0.08] bg-white/95 shadow-[0_18px_46px_rgba(15,23,42,0.16)] backdrop-blur-xl outline-none dark:border-white/10 dark:bg-[#1a1f2c]/95"
                      >
                        <div className="flex items-start justify-between gap-2 border-b border-black/[0.05] px-4 py-3 dark:border-white/[0.07]">
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-bold text-[#111827] dark:text-white">
                                {t("oioiAccount.stowedExhaustedTitle")}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[11px] leading-snug text-[#6e6e73] dark:text-gray-400">
                              {t("oioiAccount.stowedExhaustedDesc")}
                            </p>
                          </div>
                          <button
                            type="button"
                            aria-label={t("common.close")}
                            onClick={() => setStowedPopoverOpen(false)}
                            className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-gray-400 transition-colors hover:bg-black/[0.06] hover:text-gray-600 dark:hover:bg-white/10 dark:hover:text-white"
                          >
                            <X className="h-3.5 w-3.5" strokeWidth={2} />
                          </button>
                        </div>

                        <div className="max-h-[min(280px,calc(var(--radix-popover-content-available-height,360px)-88px))] space-y-2 overflow-y-auto p-3">
                          {stowedEntries.length === 0 ? (
                            <div className="flex flex-col items-center justify-center gap-1.5 py-6 text-center">
                              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-black/[0.04] text-[#86868b] dark:bg-white/[0.06] dark:text-gray-400">
                                <Archive
                                  className="h-4 w-4"
                                  strokeWidth={1.8}
                                />
                              </span>
                              <div className="text-xs font-semibold text-[#374151] dark:text-gray-200">
                                {t("oioiAccount.stowedEmptyTitle")}
                              </div>
                              <p className="max-w-[240px] text-[11px] leading-snug text-[#8e8e93] dark:text-gray-400">
                                {t("oioiAccount.stowedEmptyDesc")}
                              </p>
                            </div>
                          ) : (
                            stowedEntries.map(({ item, kind }) => {
                              const itemPlan =
                                item.planId > 0
                                  ? plansByNewapiId[item.planId]
                                  : undefined;
                              const q = resolveSubscriptionQuota(
                                item,
                                itemPlan,
                                nowUnixSeconds,
                              );
                              const isPreviewing =
                                kind === "exhausted" &&
                                activeItem?.id === item.id;
                              const usedRatio =
                                kind === "exhausted"
                                  ? 100
                                  : !q.unlimitedTotal && q.totalCapUsd > 0
                                    ? Math.min(
                                        100,
                                        Math.max(
                                          0,
                                          (Math.max(
                                            0,
                                            q.totalCapUsd - q.totalRemainingUsd,
                                          ) /
                                            q.totalCapUsd) *
                                            100,
                                        ),
                                      )
                                    : 0;
                              const statusLabel =
                                kind === "exhausted"
                                  ? t("oioiAccount.stowedStatusExhausted")
                                  : kind === "expired"
                                    ? t("oioiAccount.stowedStatusExpired")
                                    : t("oioiAccount.stowedStatusInactive");
                              const statusBadgeClass =
                                kind === "exhausted"
                                  ? "bg-amber-500/12 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300"
                                  : kind === "expired"
                                    ? "bg-rose-500/12 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300"
                                    : "bg-slate-500/12 text-slate-600 dark:bg-white/10 dark:text-slate-300";
                              const itemExpiredDateText =
                                item.endTime > 0
                                  ? formatUnixDate(item.endTime, uiLang, true)
                                  : "";
                              const usedAmountUsd = Math.max(
                                0,
                                q.totalCapUsd - q.totalRemainingUsd,
                              );
                              return (
                                <div
                                  key={`${kind}-${item.id}`}
                                  className={cn(
                                    "rounded-2xl border p-3 transition-colors",
                                    isPreviewing
                                      ? "border-slate-300 bg-slate-100/90 dark:border-white/20 dark:bg-white/[0.08]"
                                      : "border-black/[0.05] bg-[#f8f9fc] dark:border-white/[0.08] dark:bg-[#131722]",
                                  )}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex min-w-0 items-center gap-1.5">
                                      <span
                                        className={cn(
                                          "h-1.5 w-1.5 shrink-0 rounded-full",
                                          kind === "exhausted"
                                            ? "bg-amber-400"
                                            : kind === "expired"
                                              ? "bg-rose-400"
                                              : "bg-slate-400",
                                        )}
                                      />
                                      <span className="truncate text-xs font-bold text-[#1f2937] dark:text-white">
                                        {item.planTitle}
                                      </span>
                                      <span
                                        className={cn(
                                          "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium leading-none",
                                          statusBadgeClass,
                                        )}
                                      >
                                        {statusLabel}
                                      </span>
                                    </div>
                                    {kind === "exhausted" ? (
                                      <span className="shrink-0 whitespace-nowrap text-[10px] font-medium text-[#64748b] dark:text-slate-400">
                                        {formatRemainingDays(
                                          item.endTime,
                                          nowUnixSeconds,
                                          uiLang,
                                        )}
                                      </span>
                                    ) : itemExpiredDateText ? (
                                      <span className="shrink-0 whitespace-nowrap font-mono text-[10px] text-[#64748b] dark:text-slate-400">
                                        {t("oioiAccount.stowedExpiredAtPrefix")}
                                        {itemExpiredDateText}
                                      </span>
                                    ) : null}
                                  </div>
                                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/10">
                                    <div
                                      className={cn(
                                        "h-full rounded-full",
                                        kind === "exhausted"
                                          ? "bg-amber-400/80"
                                          : kind === "expired"
                                            ? "bg-rose-400/70"
                                            : "bg-slate-400/70 dark:bg-slate-500/70",
                                      )}
                                      style={{ width: `${usedRatio}%` }}
                                    />
                                  </div>
                                  <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                                    <span className="font-mono text-[#64748b] dark:text-slate-400">
                                      {q.unlimitedTotal
                                        ? t("oioiAccount.unlimitedQuota")
                                        : `${formatShortQuotaUsd(usedAmountUsd)} / ${formatShortQuotaUsd(q.totalCapUsd)}`}
                                    </span>
                                    <div className="flex items-center gap-1.5">
                                      {kind === "exhausted" ? (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setPreviewingExhaustedId(item.id);
                                            setStowedPopoverOpen(false);
                                          }}
                                          className="cursor-pointer rounded-lg border border-black/[0.08] bg-white px-2 py-0.5 font-semibold text-[#374151] hover:bg-gray-50 dark:border-white/10 dark:bg-white/10 dark:text-gray-200 dark:hover:bg-white/15"
                                        >
                                          {isPreviewing
                                            ? t("oioiAccount.stowedPreviewing")
                                            : t("oioiAccount.stowedPreview")}
                                        </button>
                                      ) : null}
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setStowedPopoverOpen(false);
                                          setTopUpOpen(true);
                                        }}
                                        className="cursor-pointer rounded-lg bg-[#141417] px-2 py-0.5 font-bold text-white hover:opacity-90 dark:bg-white dark:text-[#141417]"
                                      >
                                        {IS_AGENT_EDITION
                                          ? t("oioiAccount.redeemCodeButton")
                                          : t("oioiAccount.stowedRenew")}
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-2 border-t border-black/[0.05] bg-[#f7f8fb] px-3.5 py-2.5 text-[11px] dark:border-white/[0.07] dark:bg-[#131722]/90">
                          <span className="text-[#8e8e93] dark:text-gray-400">
                            {t("oioiAccount.stowedExhaustedFooterHint")}
                          </span>
                        </div>
                      </PopoverPrimitive.Content>
                    </PopoverPrimitive.Portal>
                  </PopoverPrimitive.Root>
                </div>
              </div>
            );
          })()}

          {/* Right Column (5 cols): Unified Codex / WorkBuddy Launchpad Card */}
          <div
            className={cn(
              BENTO_CARD_CLASS,
              "flex min-w-0 flex-col justify-between gap-4 lg:col-span-5",
            )}
          >
            {/* Launchpad Header: Title + Quiet Quick Guide / Terminal Utility Controls */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className={cn(
                    "h-2 w-2 shrink-0 rounded-full",
                    isWorkbuddyMode
                      ? "bg-indigo-500 shadow-[0_0_8px_rgba(99,102,241,0.6)]"
                      : "bg-[#10b981] shadow-[0_0_8px_rgba(16,185,129,0.65)]",
                  )}
                />
                <h3 className="m-0 truncate text-[15px] font-semibold tracking-[-0.015em] text-[#1d1d1f] dark:text-white">
                  {isWorkbuddyMode
                    ? t("oioiAccount.workbuddyLaunchpadTitle")
                    : t("oioiAccount.launchpadTitle")}
                </h3>
                {isWorkbuddyMode ? (
                  <span className="shrink-0 rounded-full border border-indigo-200/70 bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-700 dark:border-indigo-500/25 dark:bg-indigo-500/15 dark:text-indigo-300">
                    {t("oioiAccount.comingSoonTag")}
                  </span>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleQuickGuideOpenChange(true)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-[#6e6e73] transition-colors hover:bg-black/[0.04] hover:text-[#1d1d1f] dark:text-[#a1a1a6] dark:hover:bg-white/[0.08] dark:hover:text-white"
                  title={t("oioiAccount.quickGuideButton")}
                >
                  <BookOpen
                    className="h-3.5 w-3.5 opacity-80"
                    strokeWidth={1.9}
                  />
                  <span>{t("oioiAccount.quickGuideButton")}</span>
                </button>
                <HoverTip content={t("oioiAccount.openTerminal")}>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenTerminal ? onOpenTerminal() : setEnvCheckOpen(true)
                    }
                    aria-label={t("oioiAccount.openTerminal")}
                    className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-[#6e6e73] transition-colors hover:bg-black/[0.04] hover:text-[#1d1d1f] dark:text-[#a1a1a6] dark:hover:bg-white/[0.08] dark:hover:text-white"
                  >
                    <Terminal className="h-3.5 w-3.5" strokeWidth={2} />
                  </button>
                </HoverTip>
              </div>
            </div>

            {/* Middle Config Group: Codex or WorkBuddy Preview */}
            {isWorkbuddyMode ? (
              <div className="my-auto space-y-3">
                <div
                  className="model-selector-card overflow-hidden rounded-[20px]"
                  data-accent="indigo"
                >
                  <button
                    type="button"
                    onClick={() =>
                      toast.info(t("oioiAccount.workbuddyComingSoonToast"))
                    }
                    className="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors hover:bg-black/[0.015] dark:hover:bg-white/[0.025]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <ModelBrandBadge modelId="claude-sonnet-4" size="md" />
                      <div className="min-w-0">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-[13.5px] font-bold tracking-tight text-[#111827] dark:text-white">
                            {t("oioiAccount.workbuddyModelPlaceholder")}
                          </span>
                          <span className="shrink-0 rounded-md border border-indigo-200/70 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-indigo-700 dark:border-indigo-500/25 dark:bg-indigo-500/15 dark:text-indigo-300">
                            {t("oioiAccount.comingSoonShort")}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-[11px] text-[#6e6e73] dark:text-gray-400">
                          {t("oioiAccount.workbuddyModelLabel")}
                        </p>
                      </div>
                    </div>
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-black/[0.04] text-[#52525b] dark:bg-white/[0.07] dark:text-gray-300">
                      <Sparkles
                        className="h-3.5 w-3.5 text-indigo-500 dark:text-indigo-400"
                        strokeWidth={2}
                      />
                    </span>
                  </button>
                  <div className="flex items-center justify-between gap-2 border-t border-black/[0.05] bg-[#f6f8fb]/85 px-3.5 py-2 dark:border-white/[0.06] dark:bg-black/25">
                    <span className="truncate text-[11px] font-medium text-[#6e6e73] dark:text-gray-400">
                      {t("oioiAccount.comingSoonTag")}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() =>
                      toast.info(t("oioiAccount.workbuddyComingSoonToast"))
                    }
                    className="apple-inner-card flex min-h-[44px] cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left transition-colors hover:border-indigo-400/50 dark:hover:border-indigo-400/40"
                  >
                    <span className="truncate text-xs font-medium text-[#3a3a3c] dark:text-[#d2d2d7]">
                      {t("oioiAccount.workbuddyFeatureGateway")}
                    </span>
                    <span className="shrink-0 rounded-full bg-black/[0.04] px-2 py-0.5 text-[10px] font-medium text-[#6e6e73] dark:bg-white/[0.08] dark:text-[#a1a1a6]">
                      {t("oioiAccount.comingSoonShort")}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      toast.info(t("oioiAccount.workbuddyComingSoonToast"))
                    }
                    className="apple-inner-card flex min-h-[44px] cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left transition-colors hover:border-indigo-400/50 dark:hover:border-indigo-400/40"
                  >
                    <span className="truncate text-xs font-medium text-[#3a3a3c] dark:text-[#d2d2d7]">
                      {t("oioiAccount.workbuddyFeatureMcp")}
                    </span>
                    <span className="shrink-0 rounded-full bg-black/[0.04] px-2 py-0.5 text-[10px] font-medium text-[#6e6e73] dark:bg-white/[0.08] dark:text-[#a1a1a6]">
                      {t("oioiAccount.comingSoonShort")}
                    </span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="my-auto space-y-3">
                {/* 1. Premium Model Selector Card + Floating Upward Picker + Integrated Utility Strip */}
                <div data-tour="oioi-model-selector">
                  <PopoverPrimitive.Root
                    open={modelPickerOpen}
                    onOpenChange={(nextOpen) => {
                      if (nextOpen) {
                        const rect =
                          modelSelectorAnchorRef.current?.getBoundingClientRect();
                        if (rect && rect.width > 0) {
                          setModelPickerWidth(Math.round(rect.width));
                        }
                        // Default to opening upward directly above the selector card; only open downward
                        // if the user scrolled the card so close to the top viewport edge that <180px remain.
                        const shouldFlipDown = Boolean(
                          rect && rect.height > 0 && rect.top < 180,
                        );
                        setModelPickerSide(shouldFlipDown ? "bottom" : "top");
                      } else {
                        setModelPickerQuery("");
                      }
                      setModelPickerOpen(nextOpen);
                    }}
                  >
                    <PopoverPrimitive.Anchor asChild>
                      <div
                        ref={modelSelectorAnchorRef}
                        data-accent="emerald"
                        data-state={modelPickerOpen ? "open" : "closed"}
                        className="model-selector-card overflow-hidden rounded-[20px]"
                      >
                        {/* Upper Trigger Area */}
                        <PopoverPrimitive.Trigger asChild>
                          <button
                            type="button"
                            data-testid="codex-model-selector-trigger"
                            aria-expanded={modelPickerOpen}
                            className="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors hover:bg-black/[0.015] dark:hover:bg-white/[0.025]"
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              <ModelBrandBadge
                                modelId={effectiveCurrentModel || "gpt"}
                                pricingIcon={
                                  effectiveCurrentModel
                                    ? pricingLookup.get(
                                        effectiveCurrentModel.toLowerCase(),
                                      )?.item.icon
                                    : undefined
                                }
                                vendorName={
                                  effectiveCurrentModel
                                    ? activeModelPresentation.vendorName
                                    : "OpenAI"
                                }
                                ownerBy={
                                  effectiveCurrentModel
                                    ? pricingLookup.get(
                                        effectiveCurrentModel.toLowerCase(),
                                      )?.item.ownerBy
                                    : undefined
                                }
                                size="md"
                              />
                              <div className="min-w-0">
                                <div className="flex min-w-0 items-center gap-1.5">
                                  <span className="truncate font-mono text-[14px] font-extrabold tracking-tight text-[#111827] dark:text-white">
                                    {effectiveCurrentModel ||
                                      t("oioiAccount.defaultModelPlaceholder")}
                                  </span>
                                  {effectiveCurrentModel ? (
                                    <span className="shrink-0 whitespace-nowrap rounded-md border border-emerald-200/70 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold leading-none text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/15 dark:text-emerald-300">
                                      {t("oioiAccount.modelPickerDefaultTag")}
                                    </span>
                                  ) : null}
                                </div>
                                <div
                                  title={activeModelPresentation.description}
                                  className="mt-1 flex min-w-0 items-center gap-1.5 text-[11px] text-[#6e6e73] dark:text-gray-400"
                                >
                                  <span className="truncate">
                                    {activeModelPresentation.description}
                                  </span>
                                  {activeModelPresentation.contextLabel ? (
                                    <>
                                      <span className="shrink-0 text-gray-300 dark:text-gray-600">
                                        ·
                                      </span>
                                      <span className="shrink-0 whitespace-nowrap font-mono text-[10.5px] font-semibold text-[#52525b] dark:text-gray-300">
                                        {activeModelPresentation.contextLabel}
                                      </span>
                                    </>
                                  ) : null}
                                </div>
                              </div>
                            </div>
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-black/[0.04] text-[#52525b] dark:bg-white/[0.07] dark:text-gray-300">
                              <ChevronUp
                                className="model-chevron h-4 w-4"
                                strokeWidth={2.1}
                              />
                            </span>
                          </button>
                        </PopoverPrimitive.Trigger>

                        {/* Integrated Utility Strip (sibling of Trigger, no nested buttons) */}
                        <div className="flex items-center justify-between gap-2 border-t border-black/[0.05] bg-[#f6f8fb]/85 px-3.5 py-2 dark:border-white/[0.06] dark:bg-black/25">
                          <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-[#6e6e73] dark:text-gray-400">
                            <span
                              title={t("oioiAccount.modelConfigLabel")}
                              className="truncate"
                            >
                              {t("oioiAccount.defaultModelShort")}
                            </span>
                            <span
                              aria-hidden="true"
                              className="shrink-0 text-gray-300 dark:text-gray-600"
                            >
                              ·
                            </span>
                            <span className="shrink-0 whitespace-nowrap font-mono text-[11px] text-[#86868b]">
                              {configuredCatalogCount > 0
                                ? t("oioiAccount.modelConfigCount", {
                                    count: configuredCatalogCount,
                                  })
                                : t("oioiAccount.modelConfigDefaultBadge")}
                            </span>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {isExtendedMode ? (
                              <button
                                type="button"
                                onClick={() => setModelConfigOpen(true)}
                                className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-1.5 py-1 text-[11px] font-semibold text-blue-600 transition-colors hover:bg-blue-500/10 dark:text-blue-400 sm:px-2"
                              >
                                <Pencil
                                  className="h-3 w-3 shrink-0"
                                  strokeWidth={2.2}
                                />
                                <span>
                                  {t("oioiAccount.modelConfigAddPill")}
                                </span>
                              </button>
                            ) : null}

                            <HoverTip
                              content={t("oioiAccount.extendedModeToggleTip")}
                            >
                              <button
                                type="button"
                                data-testid="codex-extended-mode-toggle"
                                aria-pressed={isExtendedMode}
                                aria-busy={extendedModePending || undefined}
                                disabled={
                                  extendedModePending || !onToggleExtendedMode
                                }
                                onClick={() =>
                                  void onToggleExtendedMode?.(!isExtendedMode)
                                }
                                className={cn(
                                  "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border py-1 pl-2 pr-1.5 text-[11px] transition-all",
                                  extendedModePending
                                    ? "cursor-wait border-emerald-300/85 bg-emerald-50/90 font-semibold text-emerald-700 shadow-[0_0_0_2px_rgba(16,185,129,0.12)] dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300"
                                    : cn(
                                        "cursor-pointer disabled:pointer-events-none disabled:opacity-55",
                                        isExtendedMode
                                          ? "border-emerald-200/80 bg-emerald-50/90 font-semibold text-emerald-700 hover:bg-emerald-100/70 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/20"
                                          : "border-black/[0.08] bg-[#f3f4f6] font-medium text-[#52525b] hover:bg-[#e9ebef] dark:border-white/10 dark:bg-white/[0.06] dark:text-gray-300 dark:hover:bg-white/10",
                                      ),
                                )}
                              >
                                {extendedModePending ? (
                                  <Loader2
                                    data-testid="codex-extended-mode-spinner"
                                    className="h-3 w-3 shrink-0 animate-spin text-emerald-600 dark:text-emerald-400"
                                    strokeWidth={2.2}
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <Share2
                                    className={cn(
                                      "h-3 w-3 shrink-0",
                                      isExtendedMode
                                        ? "text-emerald-600 dark:text-emerald-400"
                                        : "text-gray-400",
                                    )}
                                    strokeWidth={1.9}
                                    aria-hidden="true"
                                  />
                                )}
                                <span>
                                  {extendedModePending
                                    ? t("oioiAccount.extendedModeSwitching")
                                    : t("oioiAccount.extendedModeShort")}
                                </span>
                                <span
                                  aria-hidden="true"
                                  className={cn(
                                    "relative h-3.5 w-6 shrink-0 rounded-full transition-colors",
                                    extendedModePending
                                      ? "animate-pulse bg-emerald-400/80 dark:bg-emerald-500/50"
                                      : isExtendedMode
                                        ? "bg-emerald-500"
                                        : "bg-[#d1d5db] dark:bg-[#3f3f46]",
                                  )}
                                >
                                  <span
                                    className={cn(
                                      "absolute left-0.5 top-0.5 h-2.5 w-2.5 rounded-full bg-white shadow-sm transition-transform duration-200",
                                      extendedModePending
                                        ? "translate-x-1"
                                        : isExtendedMode
                                          ? "translate-x-2.5"
                                          : "translate-x-0",
                                    )}
                                  />
                                </span>
                              </button>
                            </HoverTip>
                          </div>
                        </div>
                      </div>
                    </PopoverPrimitive.Anchor>

                    <PopoverPrimitive.Portal>
                      <PopoverPrimitive.Content
                        data-testid="codex-model-picker-menu"
                        side={modelPickerSide}
                        align="start"
                        sideOffset={8}
                        avoidCollisions={false}
                        collisionPadding={8}
                        data-tauri-no-drag
                        style={
                          {
                            width: modelPickerWidth
                              ? `var(--radix-popover-trigger-width, ${modelPickerWidth}px)`
                              : "var(--radix-popover-trigger-width)",
                            maxWidth: "calc(100vw - 24px)",
                            maxHeight:
                              "min(312px, var(--radix-popover-content-available-height, 312px))",
                            WebkitAppRegion: "no-drag",
                          } as CSSProperties
                        }
                        className={cn(
                          "model-dropdown-panel z-[100] flex flex-col overflow-hidden rounded-[20px] border border-black/[0.09] bg-white outline-none dark:border-white/[0.12] dark:bg-[#1a1f2e]",
                          modelPickerSide === "top" && "drop-up",
                        )}
                      >
                        {/* Search Input */}
                        <div className="shrink-0 border-b border-black/[0.05] p-2.5 dark:border-white/[0.07]">
                          <div className="flex items-center gap-2 rounded-xl border border-transparent bg-[#f3f5f9] px-2.5 py-1.5 transition-colors focus-within:border-emerald-400/60 dark:bg-white/[0.06]">
                            <Search className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                            <input
                              type="text"
                              value={modelPickerQuery}
                              onChange={(e) =>
                                setModelPickerQuery(e.target.value)
                              }
                              placeholder={t(
                                "oioiAccount.modelPickerSearchPlaceholder",
                              )}
                              autoComplete="off"
                              className="w-full bg-transparent text-xs text-[#111827] placeholder:text-[#9ca3af] focus:outline-none dark:text-white"
                            />
                            {modelPickerQuery ? (
                              <button
                                type="button"
                                onClick={() => setModelPickerQuery("")}
                                aria-label={t(
                                  "oioiAccount.modelConfigSearchClear",
                                )}
                                className="flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-full text-gray-400 hover:bg-black/[0.06] hover:text-gray-600 dark:hover:bg-white/10 dark:hover:text-white"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            ) : null}
                          </div>
                        </div>

                        {/* Model List */}
                        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-1.5">
                          {filteredPickerModels.length === 0 ? (
                            <div className="py-6 text-center text-[11px] text-[#8e8e93] dark:text-gray-400">
                              {t("oioiAccount.modelPickerEmpty")}
                            </div>
                          ) : (
                            filteredPickerModels.map((item) => {
                              const isActive = item.isDefault;
                              const isSwitchingThis =
                                switchingModelId === item.modelId;
                              const pricingEntry = pricingLookup.get(
                                item.modelId.toLowerCase(),
                              );
                              return (
                                <button
                                  key={item.modelId}
                                  type="button"
                                  data-testid={`model-picker-item-${item.modelId}`}
                                  disabled={Boolean(switchingModelId)}
                                  onClick={() =>
                                    void handleQuickSelectModel(item.modelId)
                                  }
                                  className={cn(
                                    "flex w-full min-w-0 cursor-pointer items-center justify-between gap-2.5 rounded-[14px] border px-2.5 py-2 text-left transition-all disabled:opacity-60",
                                    isActive
                                      ? "border-emerald-300/70 bg-emerald-50/85 dark:border-emerald-500/35 dark:bg-emerald-500/15"
                                      : "border-transparent hover:bg-black/[0.035] dark:hover:bg-white/[0.05]",
                                  )}
                                >
                                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                    <ModelBrandBadge
                                      modelId={item.modelId}
                                      pricingIcon={pricingEntry?.item.icon}
                                      vendorName={item.vendorName}
                                      ownerBy={pricingEntry?.item.ownerBy}
                                      size="sm"
                                    />
                                    <div className="min-w-0 flex-1">
                                      <div className="flex min-w-0 items-center gap-1.5">
                                        <span
                                          className={cn(
                                            "truncate font-mono text-xs font-bold",
                                            isActive
                                              ? "text-emerald-800 dark:text-emerald-200"
                                              : "text-[#111827] dark:text-white",
                                          )}
                                        >
                                          {item.modelId}
                                        </span>
                                        {isActive ? (
                                          <span className="shrink-0 whitespace-nowrap rounded bg-emerald-100/90 px-1.5 py-0.5 text-[9.5px] font-semibold leading-none text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                                            {t(
                                              "oioiAccount.modelPickerDefaultTag",
                                            )}
                                          </span>
                                        ) : item.tag ? (
                                          <span className="shrink-0 whitespace-nowrap rounded bg-black/[0.05] px-1.5 py-0.5 text-[9.5px] font-semibold leading-none text-[#52525b] dark:bg-white/10 dark:text-gray-300">
                                            {item.tag}
                                          </span>
                                        ) : null}
                                      </div>
                                      <p
                                        title={item.description}
                                        className="mt-0.5 truncate text-[10.5px] text-[#6e6e73] dark:text-gray-400"
                                      >
                                        {item.description}
                                      </p>
                                    </div>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-1.5">
                                    {item.contextLabel ? (
                                      <span className="font-mono text-[10px] font-semibold text-[#8e8e93] dark:text-gray-400">
                                        {item.contextLabel}
                                      </span>
                                    ) : null}
                                    {isSwitchingThis ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-500" />
                                    ) : isActive ? (
                                      <span className="flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 text-white">
                                        <Check
                                          className="h-2.5 w-2.5"
                                          strokeWidth={3}
                                        />
                                      </span>
                                    ) : (
                                      <span className="h-4 w-4" />
                                    )}
                                  </div>
                                </button>
                              );
                            })
                          )}
                        </div>

                        {/* Footer */}
                        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-black/[0.05] bg-[#f7f8fc] px-2.5 py-1.5 text-[11px] dark:border-white/[0.07] dark:bg-[#131722]">
                          {isExtendedMode ? (
                            <button
                              type="button"
                              onClick={() => {
                                setModelPickerOpen(false);
                                setModelPickerQuery("");
                                setModelConfigOpen(true);
                              }}
                              className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1 font-semibold text-blue-600 transition-colors hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-500/15"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              <span>{t("oioiAccount.modelConfigAddPill")}</span>
                            </button>
                          ) : (
                            <>
                              <span className="truncate px-1 text-[10.5px] text-[#8e8e93] dark:text-gray-400">
                                {t("oioiAccount.modelPickerExtendedHint")}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setModelPickerOpen(false);
                                  setModelPickerQuery("");
                                  setModelConfigOpen(true);
                                }}
                                className="inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 font-semibold text-blue-600 transition-colors hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-500/15"
                              >
                                <Pencil className="h-3 w-3" />
                                <span>
                                  {t("oioiAccount.modelPickerManageModels")}
                                </span>
                              </button>
                            </>
                          )}
                        </div>
                      </PopoverPrimitive.Content>
                    </PopoverPrimitive.Portal>
                  </PopoverPrimitive.Root>
                </div>

                {/* 2. Quiet Inline Feature Switch & Tutorial Entry */}
                <div
                  data-tour="oioi-feature-switches"
                  className="apple-inner-card grid grid-cols-1 gap-2.5 rounded-xl px-3.5 py-2.5 sm:grid-cols-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <HoverTip content={t("oioiAccount.zhLaunchTooltip")}>
                      <span className="cursor-default whitespace-nowrap text-xs font-medium text-[#3a3a3c] dark:text-[#d2d2d7]">
                        {t("oioiAccount.zhLaunchLabel")}
                      </span>
                    </HoverTip>
                    {isDesktopZhLocked ? (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => setDesktopZhUnlockOpen(true)}
                        disabled={launchingApp}
                        className="h-6 shrink-0 gap-1 rounded-full bg-[#1d1d1f] px-2.5 text-[11px] font-medium text-white hover:bg-zinc-800 dark:bg-white dark:text-[#1d1d1f] dark:hover:bg-zinc-200"
                      >
                        <Lock className="h-2.5 w-2.5" strokeWidth={2.2} />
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
                        className="data-[state=checked]:bg-emerald-500"
                      />
                    )}
                  </div>

                  <div className="flex items-center sm:border-l sm:border-black/[0.06] sm:pl-2.5 sm:dark:border-white/[0.08]">
                    <button
                      type="button"
                      onClick={() => setCodexTutorialOpen(true)}
                      className="group flex w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-lg text-left transition-colors"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 transition-transform group-hover:scale-105 dark:bg-emerald-500/20 dark:text-emerald-300">
                          <Play className="h-2.5 w-2.5 fill-current" />
                        </span>
                        <span className="whitespace-nowrap text-xs font-medium text-[#3a3a3c] group-hover:text-[#1d1d1f] dark:text-[#d2d2d7] dark:group-hover:text-white">
                          {t("oioiAccount.codexTutorialButton")}
                        </span>
                      </span>
                      <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-medium text-emerald-700 transition-colors group-hover:bg-emerald-500/20 dark:bg-emerald-500/20 dark:text-emerald-300">
                        {t("oioiAccount.codexTutorialWatchTag")}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Hero Action Row: Metallic Gold Recharge/Redeem + Dynamic Obsidian Launch CTA */}
            <div data-tour="oioi-launch-actions" className="space-y-2.5 pt-1">
              <div className="flex items-stretch gap-2.5">
                <button
                  type="button"
                  onClick={() => setTopUpOpen(true)}
                  className="gold-recharge-btn inline-flex h-[50px] shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl px-3.5 text-[13px] font-bold tracking-wide transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] sm:px-5 sm:text-sm"
                >
                  <Crown
                    className="h-4 w-4 shrink-0 text-[#5c3709]"
                    strokeWidth={2.1}
                  />
                  <span>
                    {IS_AGENT_EDITION
                      ? t("oioiAccount.redeemCodeButton")
                      : t("oioiAccount.rechargeButton")}
                  </span>
                </button>

                <div className="min-w-0 flex-1">
                  {isWorkbuddyMode ? (
                    <HoverTip
                      content={t("oioiAccount.workbuddyComingSoonToast")}
                    >
                      <OiOiHeroLaunchButton
                        theme="workbuddy-green"
                        label={t("oioiAccount.launchWorkbuddyClient")}
                        onClick={() =>
                          toast.info(t("oioiAccount.workbuddyComingSoonToast"))
                        }
                      />
                    </HoverTip>
                  ) : (
                    <HoverTip content={t("oioiAccount.launchCodexClientTip")}>
                      <OiOiHeroLaunchButton
                        theme="oioi-blue"
                        loading={launchingApp}
                        disabled={launchingApp || syncing}
                        label={
                          launchingApp
                            ? t("oioiAccount.launchingApp")
                            : t("oioiAccount.launchNow")
                        }
                        onClick={() => void handleOpenDesktopApp()}
                      />
                    </HoverTip>
                  )}
                </div>
              </div>

              {/* Quiet Bottom Status Bar */}
              <div className="flex items-center justify-between gap-2 px-0.5 text-[11px] text-[#86868b]">
                <button
                  type="button"
                  onClick={() => setEnvCheckOpen(true)}
                  className="inline-flex cursor-pointer items-center gap-1.5 transition-colors hover:text-[#1d1d1f] dark:hover:text-white"
                >
                  <Activity
                    className="h-3.5 w-3.5 text-emerald-500"
                    strokeWidth={2}
                  />
                  <span>{t("oioiAccount.envCheckAction")}</span>
                  <span aria-hidden="true" className="opacity-40">
                    ·
                  </span>
                  <span className="font-medium text-emerald-600 dark:text-emerald-400">
                    {t("oioiAccount.envReadyShort")}
                  </span>
                </button>
                <span className="truncate">
                  {isWorkbuddyMode
                    ? t("oioiAccount.workbuddyQuotaShareHint")
                    : t("oioiAccount.modelRestartHintShort")}
                </span>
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
        <>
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
            onOpenInvite={() => setInviteOpen(true)}
          />
          <OiOiInviteDialog
            open={inviteOpen}
            onOpenChange={setInviteOpen}
            onApplyRebate={
              onOpenTickets
                ? () => {
                    setInviteOpen(false);
                    setTopUpOpen(false);
                    onOpenTickets("billing");
                  }
                : undefined
            }
          />
        </>
      )}

      <OiOiEnvCheckDialog
        open={envCheckOpen}
        onOpenChange={setEnvCheckOpen}
        authenticated={true}
        onResyncConfig={() => loadBootstrap(false)}
        onOpenTopUp={() => setTopUpOpen(true)}
      />

      <OiOiQuickGuideDialog
        open={quickGuideOpen}
        onOpenChange={handleQuickGuideOpenChange}
        onOpenModelConfig={() => setModelConfigOpen(true)}
        onOpenEnvCheck={() => setEnvCheckOpen(true)}
        codexAppMode={codexAppMode}
      />

      <OiOiCodexTutorialDialog
        open={codexTutorialOpen}
        onOpenChange={setCodexTutorialOpen}
      />

      <OiOiLowBalanceDialog
        open={lowBalanceOpen}
        onOpenChange={setLowBalanceOpen}
        onViewNow={handleLowBalanceViewNow}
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
          if (!launchingApp) {
            setRestartConfirmApp(null);
            setRestartConfirmDetail(null);
          }
        }}
      />
    </section>
  );
}
