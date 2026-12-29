import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  Check,
  Copy,
  Crown,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import {
  DESKTOP_APP_NOT_INSTALLED_PREFIX,
  oioiAccountApi,
  type OiOiPricingModelItem,
} from "@/lib/api/oioiAccount";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ProviderIcon } from "@/components/ProviderIcon";
import { ModelBrandBadge } from "@/components/oioi/ModelBrandBadge";
import { resolveModelBrandIcon } from "@/components/oioi/modelVisualMeta";
import { handleDesktopLaunchOutcome } from "@/components/oioi/desktopLaunchFeedback";
import { IS_AGENT_EDITION } from "@/config/edition";
import { toast } from "@/lib/toast";
import { openCodexRestartReminder } from "@/utils/codexRestartReminder";
import { extractErrorMessage } from "@/utils/errorUtils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ModelDetailDialog } from "@/components/models/ModelDetailDialog";
import {
  computeVisibleGroups,
  formatPrice,
  formatRatioMultiplier,
  formatTokenThreshold,
  modelMatchesGroup,
  parseModelPricing,
  resolveEffectiveGroup,
  sortModels,
  type BillingFilter,
  type CurrencyDisplay,
  type ModelSortOption,
  type PricingUnit,
} from "@/components/models/pricingParser";
import {
  isHiddenOiOiModel,
  isUnsupportedCodexModel,
} from "@/components/oioi/modelConfigUtils";
import { cn } from "@/lib/utils";

export interface ModelsPageProps {
  onModelChanged?: () => void;
  onGoHome?: () => void;
}

const VENDOR_DOT_COLORS: Record<string, string> = {
  gemini: "bg-blue-500",
  openai: "bg-emerald-500",
  claude: "bg-amber-500",
  deepseek: "bg-indigo-500",
};

function vendorDotClass(vendorName: string | undefined): string {
  const key = vendorName?.trim().toLowerCase() ?? "";
  return VENDOR_DOT_COLORS[key] ?? "bg-[#737373]";
}

export function ModelsPage({ onModelChanged, onGoHome }: ModelsPageProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const [searchTerm, setSearchTerm] = useState("");
  const [selectedVendorId, setSelectedVendorId] = useState<number | "all">(
    "all",
  );
  const [selectedGroup, setSelectedGroup] = useState<string>("all");
  const [billingFilter, setBillingFilter] = useState<BillingFilter>("all");
  const [sortBy, setSortBy] = useState<ModelSortOption>("recommended");
  const unit: PricingUnit = "1M";
  const currency: CurrencyDisplay = "USD";
  const [activeModel, setActiveModel] = useState<string | null>(null);
  const [settingModelName, setSettingModelName] = useState<string | null>(null);
  const [detailModel, setDetailModel] = useState<OiOiPricingModelItem | null>(
    null,
  );
  const [launchingApp, setLaunchingApp] = useState(false);
  const [restartConfirmApp, setRestartConfirmApp] = useState<string | null>(
    null,
  );
  const [restartConfirmDetail, setRestartConfirmDetail] = useState<
    string | null
  >(null);

  const pricingQuery = useQuery({
    queryKey: ["oioi-model-pricing"],
    queryFn: () => oioiAccountApi.listModelPricing(),
    staleTime: 60_000,
    retry: 1,
  });

  const accountQuery = useQuery({
    queryKey: ["oioi-models-account-context"],
    queryFn: async () => {
      try {
        const session = await oioiAccountApi.getSession();
        if (!session.authenticated) return null;
        return await oioiAccountApi.status().catch(() => null);
      } catch {
        return null;
      }
    },
    staleTime: 60_000,
    retry: false,
  });

  const pricing = pricingQuery.data ?? null;

  const visiblePricingModels = useMemo(
    () =>
      pricing
        ? pricing.models.filter((model) => !isHiddenOiOiModel(model.modelName))
        : [],
    [pricing],
  );

  useEffect(() => {
    if (pricing) {
      setActiveModel(pricing.currentModel ?? null);
    }
  }, [pricing]);

  const accountCurrentGroup = accountQuery.data?.account.currentGroup ?? null;

  const vendorMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const vendor of pricing?.vendors ?? []) {
      map.set(vendor.id, vendor.name);
    }
    return map;
  }, [pricing?.vendors]);

  const visibleGroups = useMemo(() => {
    if (!pricing) return [];
    return computeVisibleGroups(
      visiblePricingModels,
      pricing.groupRatio,
      pricing.usableGroup,
      pricing.autoGroups,
    );
  }, [pricing, visiblePricingModels]);

  const preVendorModels = useMemo(() => {
    if (!pricing) return [];
    const q = searchTerm.trim().toLowerCase();
    return visiblePricingModels.filter((model) => {
      if (billingFilter === "token" && model.quotaType !== 0) return false;
      if (billingFilter === "perCall" && model.quotaType !== 1) return false;
      if (!modelMatchesGroup(model, selectedGroup, pricing.autoGroups)) {
        return false;
      }
      if (q) {
        const nameMatch = model.modelName.toLowerCase().includes(q);
        const descMatch = model.description.toLowerCase().includes(q);
        if (!nameMatch && !descMatch) return false;
      }
      return true;
    });
  }, [pricing, visiblePricingModels, billingFilter, selectedGroup, searchTerm]);

  const vendorCounts = useMemo(() => {
    const map = new Map<number, number>();
    for (const model of preVendorModels) {
      if (model.vendorId != null) {
        map.set(model.vendorId, (map.get(model.vendorId) ?? 0) + 1);
      }
    }
    return map;
  }, [preVendorModels]);

  const filteredModels = useMemo(() => {
    if (!pricing) return [];
    const byVendor =
      selectedVendorId === "all"
        ? preVendorModels
        : preVendorModels.filter(
            (model) => model.vendorId === selectedVendorId,
          );
    return sortModels(byVendor, sortBy, pricing, selectedGroup);
  }, [preVendorModels, selectedVendorId, sortBy, pricing, selectedGroup]);

  const syncedTimeLabel = useMemo(() => {
    if (!pricing?.fetchedAt) return null;
    try {
      return new Date(pricing.fetchedAt * 1000).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return null;
    }
  }, [pricing?.fetchedAt]);

  const handleCopyModelName = async (modelName: string) => {
    try {
      await navigator.clipboard.writeText(modelName);
      toast.success(t("modelsPage.copiedModelName", { model: modelName }));
    } catch {
      toast.error(t("modelsPage.copyFailed"));
    }
  };

  const handleSetDefaultModel = async (modelName: string) => {
    setSettingModelName(modelName);
    try {
      const updated = await oioiAccountApi.setModel(modelName);
      setActiveModel(updated || modelName);
      openCodexRestartReminder({
        summary: t("modelsPage.setDefaultSuccess", {
          model: updated || modelName,
        }),
      });
      void queryClient.invalidateQueries({ queryKey: ["providers", "codex"] });
      void queryClient.invalidateQueries({ queryKey: ["oioi-model-pricing"] });
      onModelChanged?.();
    } catch (err) {
      toast.error(extractErrorMessage(err) || t("modelsPage.setDefaultError"));
    } finally {
      setSettingModelName(null);
    }
  };

  const handleLaunchDesktopApp = async (forceRestart = false) => {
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
        void queryClient.invalidateQueries({
          queryKey: ["providers", "codex"],
        });
        onModelChanged?.();
      }
      handleDesktopLaunchOutcome(res, t, (appName, detail) => {
        setRestartConfirmApp(appName);
        setRestartConfirmDetail(detail ?? null);
      });
    } catch (err) {
      setRestartConfirmApp(null);
      setRestartConfirmDetail(null);
      const raw = extractErrorMessage(err) || t("oioiAccount.launchAppFailed");
      if (raw.startsWith(DESKTOP_APP_NOT_INSTALLED_PREFIX)) {
        const clean =
          raw.slice(DESKTOP_APP_NOT_INSTALLED_PREFIX.length).trim() ||
          t("oioiAccount.launchAppFailed");
        toast.info(clean);
      } else {
        toast.error(raw);
      }
    } finally {
      setLaunchingApp(false);
    }
  };

  const handleResetFilters = () => {
    setSearchTerm("");
    setSelectedVendorId("all");
    setSelectedGroup("all");
    setBillingFilter("all");
  };

  const selectedGroupRatio =
    selectedGroup !== "all" && selectedGroup !== "auto" && pricing
      ? (pricing.groupRatio[selectedGroup] ?? 1)
      : null;

  const unitSuffix = t("modelsPage.perMillionSuffix");

  const detailVendorName =
    detailModel?.vendorId != null
      ? vendorMap.get(detailModel.vendorId)
      : undefined;
  const detailEffectiveGroup =
    detailModel && pricing
      ? resolveEffectiveGroup(
          detailModel,
          selectedGroup,
          pricing.groupRatio,
          pricing.autoGroups,
        )
      : { group: null, ratio: 1 };

  return (
    <div
      id="main-content"
      className="min-h-0 flex-1 overflow-y-auto scroll-stable px-5 py-6 sm:px-7"
    >
      <div className="mx-auto w-full max-w-5xl space-y-5">
        {/* Page Header & Top Controls */}
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="m-0 text-lg font-semibold tracking-tight text-[#0d0d0d] dark:text-white">
                {t("modelsPage.title")}
              </h2>
              {activeModel && (
                <span className="rounded-full bg-[#f4f4f2] px-2.5 py-0.5 font-mono text-[11px] font-medium text-[#525252] dark:bg-[#222222] dark:text-[#c4c4c4]">
                  {t("modelsPage.activeModelBadge", { model: activeModel })}
                </span>
              )}
              {accountCurrentGroup && (
                <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                  {t("modelsPage.activeGroupBadge", {
                    group: accountCurrentGroup,
                  })}
                </span>
              )}
            </div>
            <p className="m-0 text-xs text-[#6e6e6e] dark:text-[#999]">
              {pricing
                ? t("modelsPage.subtitle", {
                    count: visiblePricingModels.length,
                  })
                : t("modelsPage.subtitleLoading")}
              {syncedTimeLabel
                ? ` · ${t("modelsPage.lastSyncedAt", { time: syncedTimeLabel })}`
                : ""}
            </p>
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div className="space-y-3 rounded-2xl border border-black/[0.07] bg-[#f9f9f8] p-4 dark:border-white/[0.1] dark:bg-[#161616]">
          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
            {/* Search Input */}
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#888]" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={t("modelsPage.searchPlaceholder")}
                aria-label={t("modelsPage.searchPlaceholder")}
                className="h-9 w-full rounded-xl border border-black/[0.08] bg-white pl-9 pr-8 text-xs text-[#0d0d0d] outline-none transition-colors placeholder:text-[#888] focus:border-black/30 dark:border-white/[0.12] dark:bg-[#111111] dark:text-white dark:focus:border-white/30"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm("")}
                  aria-label={t("modelsPage.clearSearch")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#888] hover:text-[#0d0d0d] dark:hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* Billing Type Pills */}
            <div className="inline-flex w-fit items-center rounded-full bg-[#eeeeec] p-0.5 dark:bg-[#222222]">
              {(
                [
                  { id: "all", label: t("modelsPage.billingAll") },
                  { id: "token", label: t("modelsPage.billingToken") },
                  { id: "perCall", label: t("modelsPage.billingPerCall") },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setBillingFilter(item.id)}
                  className={cn(
                    "rounded-full px-3 py-1.5 text-xs font-medium transition-all",
                    billingFilter === item.id
                      ? "bg-[#0d0d0d] text-white shadow-sm dark:bg-white dark:text-[#0d0d0d]"
                      : "text-[#6e6e6e] hover:text-[#0d0d0d] dark:text-[#999] dark:hover:text-white",
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {/* Sort Selector */}
            <div className="w-full sm:w-44">
              <Select
                value={sortBy}
                onValueChange={(value) => setSortBy(value as ModelSortOption)}
              >
                <SelectTrigger className="h-9 rounded-xl border-black/[0.08] bg-white text-xs dark:border-white/[0.12] dark:bg-[#111111]">
                  <SelectValue placeholder={t("modelsPage.sortPlaceholder")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="recommended">
                    {t("modelsPage.sortRecommended")}
                  </SelectItem>
                  <SelectItem value="priceAsc">
                    {t("modelsPage.sortPriceAsc")}
                  </SelectItem>
                  <SelectItem value="priceDesc">
                    {t("modelsPage.sortPriceDesc")}
                  </SelectItem>
                  <SelectItem value="nameAsc">
                    {t("modelsPage.sortNameAsc")}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {pricing && (
            <div className="space-y-2 border-t border-black/[0.06] pt-2.5 dark:border-white/[0.08]">
              {/* Vendor Pills */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-[11px] font-medium text-[#6e6e6e] dark:text-[#999]">
                  {t("modelsPage.vendorLabel")}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedVendorId("all")}
                  className={cn(
                    "rounded-full px-3 py-1 text-xs font-medium transition-all",
                    selectedVendorId === "all"
                      ? "bg-[#0d0d0d] text-white shadow-sm dark:bg-white dark:text-[#0d0d0d]"
                      : "bg-[#f4f4f2] text-[#525252] hover:bg-black/[0.08] dark:bg-[#222222] dark:text-[#c4c4c4] dark:hover:bg-white/[0.12]",
                  )}
                >
                  {t("modelsPage.vendorAll", { count: preVendorModels.length })}
                </button>
                {pricing.vendors.map((vendor) => {
                  const count = vendorCounts.get(vendor.id) ?? 0;
                  const active = selectedVendorId === vendor.id;
                  const vendorVisual = resolveModelBrandIcon("", {
                    vendorName: vendor.name,
                  });
                  return (
                    <button
                      key={vendor.id}
                      type="button"
                      onClick={() => setSelectedVendorId(vendor.id)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-all",
                        active
                          ? "bg-[#0d0d0d] text-white shadow-sm dark:bg-white dark:text-[#0d0d0d]"
                          : "bg-[#f4f4f2] text-[#525252] hover:bg-black/[0.08] dark:bg-[#222222] dark:text-[#c4c4c4] dark:hover:bg-white/[0.12]",
                      )}
                    >
                      {vendorVisual.iconName ? (
                        <ProviderIcon
                          icon={vendorVisual.iconName}
                          name={vendor.name}
                          size={14}
                          showFallback={false}
                        />
                      ) : (
                        <span
                          className={cn(
                            "h-1.5 w-1.5 rounded-full",
                            vendorDotClass(vendor.name),
                          )}
                        />
                      )}
                      <span>
                        {t("modelsPage.vendorItem", {
                          name: vendor.name,
                          count,
                        })}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Route Group Pills */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-[11px] font-medium text-[#6e6e6e] dark:text-[#999]">
                    {t("modelsPage.groupLabel")}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedGroup("all")}
                    className={cn(
                      "rounded-full px-3 py-1 text-xs font-medium transition-all",
                      selectedGroup === "all"
                        ? "bg-[#0d0d0d] text-white shadow-sm dark:bg-white dark:text-[#0d0d0d]"
                        : "bg-[#f4f4f2] text-[#525252] hover:bg-black/[0.08] dark:bg-[#222222] dark:text-[#c4c4c4] dark:hover:bg-white/[0.12]",
                    )}
                  >
                    {t("modelsPage.groupAll")}
                  </button>
                  {pricing.autoGroups.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedGroup("auto")}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-all",
                        selectedGroup === "auto"
                          ? "bg-[#0d0d0d] text-white shadow-sm dark:bg-white dark:text-[#0d0d0d]"
                          : "bg-[#f4f4f2] text-[#525252] hover:bg-black/[0.08] dark:bg-[#222222] dark:text-[#c4c4c4] dark:hover:bg-white/[0.12]",
                      )}
                    >
                      {accountCurrentGroup === "auto" && (
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      )}
                      <span>{t("modelsPage.groupAuto")}</span>
                    </button>
                  )}
                  {visibleGroups.map((group) => {
                    const active = selectedGroup === group.id;
                    const isCurrent = accountCurrentGroup === group.id;
                    return (
                      <button
                        key={group.id}
                        type="button"
                        title={group.description || group.id}
                        onClick={() => setSelectedGroup(group.id)}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-mono text-xs font-medium transition-all",
                          active
                            ? "bg-[#0d0d0d] text-white shadow-sm dark:bg-white dark:text-[#0d0d0d]"
                            : "bg-[#f4f4f2] text-[#525252] hover:bg-black/[0.08] dark:bg-[#222222] dark:text-[#c4c4c4] dark:hover:bg-white/[0.12]",
                        )}
                      >
                        {isCurrent && (
                          <span
                            className="h-1.5 w-1.5 rounded-full bg-emerald-500"
                            title={t("modelsPage.currentAccountGroupTag")}
                          />
                        )}
                        <span>
                          {t("modelsPage.groupChip", {
                            name: group.id,
                            ratio: formatRatioMultiplier(group.ratio),
                          })}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {onGoHome ? (
                  <button
                    type="button"
                    onClick={onGoHome}
                    className="gold-recharge-btn ml-auto inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-4 py-1.5 text-xs font-bold tracking-wide transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98]"
                  >
                    <Crown
                      className="h-3.5 w-3.5 shrink-0 text-[#5c3709]"
                      strokeWidth={2.1}
                    />
                    <span>
                      {IS_AGENT_EDITION
                        ? t("modelsPage.goToRedeemButton")
                        : t("modelsPage.goToRechargeButton")}
                    </span>
                  </button>
                ) : null}
              </div>
            </div>
          )}
        </div>

        {/* Summary Strip */}
        {pricing && !pricingQuery.isError && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-xs text-[#6e6e6e] dark:text-[#999]">
            <span>
              {t("modelsPage.resultCount", {
                shown: filteredModels.length,
                total: visiblePricingModels.length,
              })}
            </span>
            {selectedGroupRatio !== null && (
              <span className="font-mono">
                {t("modelsPage.activeRatioHint", {
                  group: selectedGroup,
                  ratio: formatRatioMultiplier(selectedGroupRatio),
                })}
              </span>
            )}
          </div>
        )}

        {/* Loading Skeleton */}
        {pricingQuery.isLoading ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="h-56 animate-pulse rounded-2xl border border-black/[0.06] bg-[#f9f9f8] p-4 dark:border-white/[0.08] dark:bg-[#161616]"
              >
                <div className="h-4 w-2/3 rounded bg-black/[0.08] dark:bg-white/[0.1]" />
                <div className="mt-3 h-3 w-full rounded bg-black/[0.05] dark:bg-white/[0.06]" />
                <div className="mt-2 h-3 w-4/5 rounded bg-black/[0.05] dark:bg-white/[0.06]" />
                <div className="mt-5 h-20 rounded-xl bg-black/[0.04] dark:bg-white/[0.05]" />
              </div>
            ))}
          </div>
        ) : pricingQuery.isError ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-black/[0.07] bg-[#f9f9f8] px-6 py-12 text-center dark:border-white/[0.1] dark:bg-[#161616]">
            <AlertCircle className="h-8 w-8 text-[#6e6e6e] dark:text-[#999]" />
            <h3 className="mt-3 text-sm font-semibold text-[#0d0d0d] dark:text-white">
              {t("modelsPage.loadErrorTitle")}
            </h3>
            <p className="mt-1 max-w-md text-xs text-[#6e6e6e] dark:text-[#999]">
              {extractErrorMessage(pricingQuery.error)}
            </p>
            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                onClick={() => void pricingQuery.refetch()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0d0d0d] px-4 py-2 text-xs font-medium text-white transition-opacity hover:opacity-85 dark:bg-white dark:text-[#0d0d0d]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{t("modelsPage.retryButton")}</span>
              </button>
            </div>
          </div>
        ) : filteredModels.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-black/[0.07] bg-[#f9f9f8] px-6 py-12 text-center dark:border-white/[0.1] dark:bg-[#161616]">
            <h3 className="m-0 text-sm font-semibold text-[#0d0d0d] dark:text-white">
              {t("modelsPage.emptyTitle")}
            </h3>
            <p className="mt-1 text-xs text-[#6e6e6e] dark:text-[#999]">
              {t("modelsPage.emptyHint")}
            </p>
            <button
              type="button"
              onClick={handleResetFilters}
              className="mt-4 inline-flex items-center rounded-full bg-[#0d0d0d] px-4 py-2 text-xs font-medium text-white transition-opacity hover:opacity-85 dark:bg-white dark:text-[#0d0d0d]"
            >
              {t("modelsPage.resetFilters")}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {filteredModels.map((model) => {
              const parsed = parseModelPricing(model);
              const vendorName =
                model.vendorId != null
                  ? vendorMap.get(model.vendorId)
                  : undefined;
              const effectiveGroup = pricing
                ? resolveEffectiveGroup(
                    model,
                    selectedGroup,
                    pricing.groupRatio,
                    pricing.autoGroups,
                  )
                : { group: null, ratio: 1 };
              const isActive = activeModel === model.modelName;
              const canSetDefault =
                model.quotaType === 0 &&
                !isUnsupportedCodexModel(model.modelName) &&
                Boolean(pricing?.managedProviderReady);
              const isSetting = settingModelName === model.modelName;
              const primaryTier = parsed.tiers[0];
              const visibleGroupList = model.enableGroups.slice(0, 2);
              const extraGroupCount = Math.max(
                0,
                model.enableGroups.length - visibleGroupList.length,
              );

              return (
                <article
                  key={model.modelName}
                  className={cn(
                    "flex flex-col justify-between rounded-2xl border bg-white p-4 shadow-sm transition-colors dark:bg-[#161616]",
                    isActive
                      ? "border-[#0d0d0d] dark:border-white"
                      : "border-black/[0.07] hover:border-black/[0.15] dark:border-white/[0.1] dark:hover:border-white/[0.2]",
                  )}
                >
                  <div>
                    {/* Top Row: Brand Logo + Name + Copy + Active Pill */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <ModelBrandBadge
                          modelId={model.modelName}
                          pricingIcon={model.icon}
                          vendorName={vendorName}
                          ownerBy={model.ownerBy}
                          size="sm"
                        />
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            <h3
                              title={model.modelName}
                              className="m-0 truncate font-mono text-sm font-semibold text-[#0d0d0d] dark:text-white"
                            >
                              {model.modelName}
                            </h3>
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopyModelName(model.modelName)
                              }
                              title={t("modelsPage.copyModelName")}
                              aria-label={t("modelsPage.copyModelName")}
                              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[#888] transition-colors hover:bg-black/[0.05] hover:text-[#0d0d0d] dark:hover:bg-white/[0.08] dark:hover:text-white"
                            >
                              <Copy className="h-3 w-3" />
                            </button>
                          </div>
                          {vendorName && (
                            <div className="text-[11px] font-medium text-[#6e6e6e] dark:text-[#999]">
                              {vendorName}
                            </div>
                          )}
                        </div>
                      </div>

                      {isActive ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#0d0d0d] px-2.5 py-0.5 text-[11px] font-medium text-white dark:bg-white dark:text-[#0d0d0d]">
                          <Check className="h-3 w-3" />
                          {t("modelsPage.defaultBadge")}
                        </span>
                      ) : canSetDefault ? (
                        <button
                          type="button"
                          disabled={isSetting}
                          onClick={() =>
                            void handleSetDefaultModel(model.modelName)
                          }
                          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-black/[0.12] bg-[#f4f4f2] px-2.5 py-0.5 text-[11px] font-medium text-[#0d0d0d] transition-colors hover:border-[#0d0d0d] hover:bg-[#0d0d0d] hover:text-white disabled:pointer-events-none disabled:opacity-60 dark:border-white/[0.16] dark:bg-[#222222] dark:text-white dark:hover:border-white dark:hover:bg-white dark:hover:text-[#0d0d0d]"
                        >
                          {isSetting && (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          )}
                          <span>{t("modelsPage.setDefaultButton")}</span>
                        </button>
                      ) : null}
                    </div>

                    {/* Description */}
                    {model.description && (
                      <p className="mt-2 line-clamp-2 min-h-[2.25rem] text-xs leading-relaxed text-[#6e6e6e] dark:text-[#999]">
                        {model.description}
                      </p>
                    )}

                    {/* Pricing Summary Box */}
                    <div className="mt-3 rounded-xl border border-black/[0.05] bg-[#fafaf9] p-3 dark:border-white/[0.07] dark:bg-[#1c1c1c]">
                      <div className="mb-2 flex flex-wrap items-center gap-1.5">
                        {parsed.isDynamic && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/12 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                            <Sparkles className="h-2.5 w-2.5" />
                            {t("modelsPage.dynamicBadge")}
                          </span>
                        )}
                        <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-[10px] font-medium text-[#525252] dark:bg-white/[0.08] dark:text-[#c4c4c4]">
                          {parsed.kind === "perCall"
                            ? t("modelsPage.perCallModeBadge")
                            : t("modelsPage.tokenModeBadge")}
                        </span>
                        {parsed.tiers.length > 1 &&
                          primaryTier?.thresholdTokens && (
                            <span className="rounded-full bg-black/[0.05] px-2 py-0.5 font-mono text-[10px] text-[#525252] dark:bg-white/[0.08] dark:text-[#c4c4c4]">
                              {t("modelsPage.tierLteHint", {
                                tokens: formatTokenThreshold(
                                  primaryTier.thresholdTokens,
                                ),
                              })}
                            </span>
                          )}
                        {parsed.dynamicMultiplierHint === "4k" &&
                          parsed.dynamicMultiplierFactor !== undefined && (
                            <span className="rounded-full bg-black/[0.05] px-2 py-0.5 font-mono text-[10px] text-[#525252] dark:bg-white/[0.08] dark:text-[#c4c4c4]">
                              {t("modelsPage.fourKDoubleHint", {
                                factor: formatRatioMultiplier(
                                  parsed.dynamicMultiplierFactor,
                                ),
                              })}
                            </span>
                          )}
                        {effectiveGroup.ratio !== 1 && (
                          <span className="ml-auto font-mono text-[10px] font-medium text-[#0d0d0d] dark:text-white">
                            {formatRatioMultiplier(effectiveGroup.ratio)}
                          </span>
                        )}
                      </div>

                      {parsed.kind === "perCall" ? (
                        <div className="flex items-end justify-between gap-2">
                          <div>
                            <div className="text-[11px] text-[#6e6e6e] dark:text-[#999]">
                              {t("modelsPage.perCallRateLabel")}
                            </div>
                            <div className="mt-0.5 font-mono text-base font-semibold tabular-nums text-[#0d0d0d] dark:text-white">
                              {formatPrice(
                                parsed.baseCallPrice ?? model.modelPrice,
                                effectiveGroup.ratio,
                                unit,
                                currency,
                                "perCall",
                              )}{" "}
                              <span className="text-[11px] font-normal text-[#6e6e6e] dark:text-[#999]">
                                {t("modelsPage.perCallUnitSuffix")}
                              </span>
                            </div>
                          </div>
                          {parsed.dynamicMultiplierHint === "4k" &&
                            parsed.dynamicMultiplierFactor !== undefined && (
                              <div className="text-right">
                                <div className="text-[11px] text-[#6e6e6e] dark:text-[#999]">
                                  {t("modelsPage.fourKRateLabel")}
                                </div>
                                <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-[#525252] dark:text-[#c4c4c4]">
                                  {formatPrice(
                                    (parsed.baseCallPrice ?? model.modelPrice) *
                                      parsed.dynamicMultiplierFactor,
                                    effectiveGroup.ratio,
                                    unit,
                                    currency,
                                    "perCall",
                                  )}
                                </div>
                              </div>
                            )}
                        </div>
                      ) : (
                        <div
                          className={cn(
                            "grid gap-2",
                            primaryTier?.cacheReadPer1M !== undefined
                              ? "grid-cols-3"
                              : "grid-cols-2",
                          )}
                        >
                          <div>
                            <div className="text-[11px] text-[#6e6e6e] dark:text-[#999]">
                              {t("modelsPage.inputRateLabel")}
                            </div>
                            <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-[#0d0d0d] dark:text-white">
                              {formatPrice(
                                primaryTier?.inputPer1M,
                                effectiveGroup.ratio,
                                unit,
                                currency,
                                "token",
                              )}
                              <span className="ml-0.5 text-[10px] font-normal text-[#888]">
                                {unitSuffix}
                              </span>
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-[#6e6e6e] dark:text-[#999]">
                              {t("modelsPage.outputRateLabel")}
                            </div>
                            <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-[#0d0d0d] dark:text-white">
                              {formatPrice(
                                primaryTier?.outputPer1M,
                                effectiveGroup.ratio,
                                unit,
                                currency,
                                "token",
                              )}
                              <span className="ml-0.5 text-[10px] font-normal text-[#888]">
                                {unitSuffix}
                              </span>
                            </div>
                          </div>
                          {primaryTier?.cacheReadPer1M !== undefined && (
                            <div>
                              <div className="text-[11px] text-[#6e6e6e] dark:text-[#999]">
                                {t("modelsPage.cacheReadRateLabel")}
                              </div>
                              <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-[#0d0d0d] dark:text-white">
                                {formatPrice(
                                  primaryTier.cacheReadPer1M,
                                  effectiveGroup.ratio,
                                  unit,
                                  currency,
                                  "token",
                                )}
                                <span className="ml-0.5 text-[10px] font-normal text-[#888]">
                                  {unitSuffix}
                                </span>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Card Footer */}
                  <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-black/[0.05] pt-3 dark:border-white/[0.07]">
                    <div className="min-w-0 space-y-0.5 text-[11px] text-[#6e6e6e] dark:text-[#999]">
                      <div className="truncate font-mono">
                        {t("modelsPage.groupsPrefix", {
                          groups: `${visibleGroupList.join(", ")}${
                            extraGroupCount > 0
                              ? ` ${t("modelsPage.moreGroups", {
                                  count: extraGroupCount,
                                })}`
                              : ""
                          }`,
                        })}
                      </div>
                      {model.supportedEndpointTypes.length > 0 && (
                        <div className="truncate font-mono">
                          {t("modelsPage.endpointsPrefix", {
                            endpoints: model.supportedEndpointTypes.join(", "),
                          })}
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDetailModel(model)}
                        className="inline-flex items-center rounded-full bg-[#f4f4f2] px-3 py-1.5 text-xs font-medium text-[#0d0d0d] transition-colors hover:bg-black/[0.08] dark:bg-[#222222] dark:text-white dark:hover:bg-white/[0.14]"
                      >
                        {t("modelsPage.detailsButton")}
                      </button>
                      {isActive && (
                        <button
                          type="button"
                          disabled={launchingApp}
                          onClick={() => void handleLaunchDesktopApp()}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[#0d0d0d] px-3 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-85 disabled:pointer-events-none disabled:opacity-60 dark:bg-white dark:text-[#0d0d0d]"
                        >
                          {launchingApp ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Play className="h-3 w-3 fill-current" />
                          )}
                          <span>
                            {launchingApp
                              ? t("modelsPage.launchingClientButton")
                              : t("modelsPage.useNowButton")}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        <ModelDetailDialog
          open={detailModel !== null}
          onOpenChange={(open) => {
            if (!open) setDetailModel(null);
          }}
          model={detailModel}
          pricing={pricing}
          vendorName={detailVendorName}
          effectiveGroup={detailEffectiveGroup}
          unit={unit}
          currency={currency}
          isActiveModel={
            detailModel !== null && activeModel === detailModel.modelName
          }
          canSetDefault={
            detailModel !== null &&
            detailModel.quotaType === 0 &&
            !isUnsupportedCodexModel(detailModel.modelName) &&
            Boolean(pricing?.managedProviderReady)
          }
          settingModel={
            detailModel !== null && settingModelName === detailModel.modelName
          }
          onSetDefault={(name) => void handleSetDefaultModel(name)}
          onCopyName={(name) => void handleCopyModelName(name)}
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
            void handleLaunchDesktopApp(true);
          }}
          onCancel={() => {
            if (!launchingApp) {
              setRestartConfirmApp(null);
              setRestartConfirmDetail(null);
            }
          }}
        />
      </div>
    </div>
  );
}
