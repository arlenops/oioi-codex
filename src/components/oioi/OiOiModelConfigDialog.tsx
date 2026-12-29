import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertCircle,
  Check,
  Info,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SearchField } from "@/components/ui/search-field";
import {
  oioiAccountApi,
  type OiOiModelPricingView,
  type OiOiSaveModelConfigView,
} from "@/lib/api/oioiAccount";
import type { ModelsDevResponse } from "@/lib/modelsDev";
import { toast } from "@/lib/toast";
import { openCodexRestartReminder } from "@/utils/codexRestartReminder";
import type { CodexCatalogModel } from "@/types";
import type { AppMode } from "@/types/proxy";
import { applyEditionBrand } from "@/config/edition";
import {
  buildCatalogEntriesForSave,
  buildModelConfigGroups,
  extractPlazaModels,
  getCachedModelsDev,
  isCodexSeriesModel,
  requiresRoutingForSelection,
  resolvePlazaSyncedModels,
  sameModelIdSet,
  type ModelConfigOption,
} from "@/components/oioi/modelConfigUtils";
import { ModelBrandBadge } from "@/components/oioi/ModelBrandBadge";
import {
  buildPricingModelLookup,
  resolveModelPresentation,
} from "@/components/oioi/modelVisualMeta";
import { peekCachedOiOiModelPricing } from "@/components/oioi/oioiModelPlazaSync";

export interface OiOiModelConfigDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentGroup: string;
  currentModel: string;
  bootstrapDefaultModel: string;
  bootstrapModels: string[];
  managedCatalogEntries?: CodexCatalogModel[];
  managedBaseUrl?: string;
  appMode: AppMode;
  onSaved: (result: OiOiSaveModelConfigView) => Promise<void> | void;
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) return err.message;
  if (typeof err === "string" && err.trim()) return err;
  return fallback;
}

function resolveDefaultCodexFallback(
  bootstrapDefaultModel: string,
  bootstrapModels: readonly string[],
  currentModel: string,
): string {
  const bootDefault = bootstrapDefaultModel.trim();
  if (bootDefault && isCodexSeriesModel(bootDefault, bootstrapModels)) {
    return bootDefault;
  }
  const firstCodex = bootstrapModels.find((id) =>
    isCodexSeriesModel(id, bootstrapModels),
  );
  if (firstCodex?.trim()) {
    return firstCodex.trim();
  }
  return bootDefault || currentModel.trim() || "gpt-5.3-codex";
}

function pickReplacementDefault(
  remaining: readonly string[],
  bootstrapDefaultModel: string,
  bootstrapModels: readonly string[],
): string {
  if (remaining.length === 0) return "";
  const bootDefault = bootstrapDefaultModel.trim();
  if (bootDefault && remaining.includes(bootDefault)) {
    return bootDefault;
  }
  const firstCodex = remaining.find((id) =>
    isCodexSeriesModel(id, bootstrapModels),
  );
  return firstCodex ?? remaining[0];
}

export function OiOiModelConfigDialog({
  open,
  onOpenChange,
  currentGroup,
  currentModel,
  bootstrapDefaultModel,
  bootstrapModels,
  managedCatalogEntries,
  managedBaseUrl,
  appMode,
  onSaved,
}: OiOiModelConfigDialogProps) {
  const { t, i18n } = useTranslation();

  const [searchTerm, setSearchTerm] = useState("");
  const [upstreamModels, setUpstreamModels] = useState<string[]>([]);
  const [lastPricingView, setLastPricingView] =
    useState<OiOiModelPricingView | null>(null);
  const [upstreamLoaded, setUpstreamLoaded] = useState(false);
  const [fetchingUpstream, setFetchingUpstream] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [draftDefault, setDraftDefault] = useState("");

  const wasOpenRef = useRef(false);
  const dirtyRef = useRef(false);
  const lastFetchedGroupRef = useRef<string | null>(null);
  const fetchSeqRef = useRef(0);
  const modelsDevRef = useRef<ModelsDevResponse | undefined>(undefined);

  const existingCatalogIds = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const entry of managedCatalogEntries ?? []) {
      const id = entry.model?.trim();
      if (id && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
    return out;
  }, [managedCatalogEntries]);

  const hadExistingCatalog = existingCatalogIds.length > 0;

  const currentModelTrimmed = currentModel.trim();
  const initialExistingSelection = useMemo(() => {
    if (existingCatalogIds.length > 0) {
      if (
        currentModelTrimmed &&
        !existingCatalogIds.includes(currentModelTrimmed)
      ) {
        return [currentModelTrimmed, ...existingCatalogIds];
      }
      return existingCatalogIds;
    }
    return [] as string[];
  }, [existingCatalogIds, currentModelTrimmed]);

  const visibleGroupSelected = useMemo(
    () => Array.from(new Set([...initialExistingSelection, ...selectedIds])),
    [initialExistingSelection, selectedIds],
  );

  const groups = useMemo(
    () =>
      buildModelConfigGroups({
        bootstrapModels,
        upstreamModels,
        existingSelected: visibleGroupSelected,
        currentModel: currentModelTrimmed,
        upstreamLoaded,
      }),
    [
      bootstrapModels,
      upstreamModels,
      visibleGroupSelected,
      currentModelTrimmed,
      upstreamLoaded,
    ],
  );

  const refreshUpstreamModels = useCallback(
    async (groupAtCall: string) => {
      const seq = ++fetchSeqRef.current;
      setFetchingUpstream(true);
      setFetchError(null);
      try {
        let pricingView: OiOiModelPricingView | null = null;
        let fetched: string[] | null = null;

        if (typeof oioiAccountApi.listModelPricing === "function") {
          try {
            pricingView = await oioiAccountApi.listModelPricing();
            if (seq !== fetchSeqRef.current) return;
            fetched = extractPlazaModels(pricingView, {
              currentGroup: groupAtCall,
              bootstrapModels,
            }).allGroupModels;
          } catch {
            pricingView = null;
          }
        }

        if (fetched === null) {
          fetched = await oioiAccountApi.fetchModels();
          if (seq !== fetchSeqRef.current) return;
        }

        lastFetchedGroupRef.current = groupAtCall;
        setLastPricingView(pricingView);
        setUpstreamModels(fetched);
        setUpstreamLoaded(true);

        if (!dirtyRef.current && existingCatalogIds.length === 0) {
          const nextGroups = buildModelConfigGroups({
            bootstrapModels,
            upstreamModels: fetched,
            existingSelected: [],
            currentModel: currentModelTrimmed,
            upstreamLoaded: true,
          });
          const defaultSelection =
            appMode === "direct"
              ? nextGroups.defaultCodexIds
              : [...nextGroups.codexModels, ...nextGroups.extendedModels]
                  .filter((item) => !item.unsupported)
                  .map((item) => item.id);
          const nextSelected = new Set(defaultSelection);
          if (currentModelTrimmed) {
            nextSelected.add(currentModelTrimmed);
          }
          setSelectedIds(nextSelected);
        }
      } catch (err) {
        if (seq !== fetchSeqRef.current) return;
        setFetchError(
          errorMessage(
            err,
            t("oioiAccount.modelConfigFetchFailed", {
              defaultValue: "拉取上游模型列表失败，当前显示本地缓存列表",
            }),
          ),
        );
      } finally {
        if (seq === fetchSeqRef.current) {
          setFetchingUpstream(false);
        }
      }
    },
    [
      appMode,
      bootstrapModels,
      currentModelTrimmed,
      existingCatalogIds.length,
      t,
    ],
  );

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;

    dirtyRef.current = false;
    setSearchTerm("");
    setSaving(false);
    setFetchError(null);

    const groupChanged = lastFetchedGroupRef.current !== currentGroup;
    const baseUpstream = groupChanged ? [] : upstreamModels;
    const baseUpstreamLoaded = groupChanged ? false : upstreamLoaded;
    if (groupChanged) {
      setUpstreamModels([]);
      setUpstreamLoaded(false);
      setLastPricingView(null);
    }

    const initialGroups = buildModelConfigGroups({
      bootstrapModels,
      upstreamModels: baseUpstream,
      existingSelected: initialExistingSelection,
      currentModel: currentModelTrimmed,
      upstreamLoaded: baseUpstreamLoaded,
    });

    const initialSelected =
      initialExistingSelection.length > 0
        ? new Set(initialExistingSelection)
        : new Set(initialGroups.defaultCodexIds);
    const initialDefault =
      currentModelTrimmed ||
      bootstrapDefaultModel.trim() ||
      Array.from(initialSelected)[0] ||
      "";
    if (initialDefault) {
      initialSelected.add(initialDefault);
    }

    setSelectedIds(initialSelected);
    setDraftDefault(initialDefault);

    void getCachedModelsDev().then((data) => {
      if (data) modelsDevRef.current = data;
    });
    void refreshUpstreamModels(currentGroup);
  }, [
    open,
    currentGroup,
    upstreamModels,
    upstreamLoaded,
    bootstrapModels,
    initialExistingSelection,
    currentModelTrimmed,
    bootstrapDefaultModel,
    refreshUpstreamModels,
  ]);

  const selectedList = useMemo(() => Array.from(selectedIds), [selectedIds]);
  const effectiveDefault = useMemo(() => {
    const trimmed = draftDefault.trim();
    if (trimmed && selectedIds.has(trimmed)) return trimmed;
    return selectedList[0] ?? "";
  }, [draftDefault, selectedIds, selectedList]);

  const needsRouting = useMemo(
    () =>
      requiresRoutingForSelection(
        selectedList,
        effectiveDefault,
        bootstrapModels,
      ),
    [selectedList, effectiveDefault, bootstrapModels],
  );

  const hadExtendedInitially = useMemo(
    () =>
      requiresRoutingForSelection(
        initialExistingSelection,
        currentModelTrimmed,
        bootstrapModels,
      ),
    [initialExistingSelection, currentModelTrimmed, bootstrapModels],
  );

  const catalogWillChange = useMemo(() => {
    if (hadExistingCatalog) {
      return (
        !sameModelIdSet(selectedList, existingCatalogIds) ||
        (effectiveDefault !== "" && effectiveDefault !== currentModelTrimmed)
      );
    }
    return (
      needsRouting || !sameModelIdSet(selectedList, groups.defaultCodexIds)
    );
  }, [
    hadExistingCatalog,
    selectedList,
    existingCatalogIds,
    effectiveDefault,
    currentModelTrimmed,
    needsRouting,
    groups.defaultCodexIds,
  ]);

  const pricingLookup = useMemo(
    () =>
      buildPricingModelLookup(lastPricingView ?? peekCachedOiOiModelPricing()),
    [lastPricingView],
  );

  const catalogEntryMap = useMemo(() => {
    const map = new Map<string, CodexCatalogModel>();
    for (const entry of managedCatalogEntries ?? []) {
      const id = entry.model?.trim();
      if (id) map.set(id, entry);
    }
    return map;
  }, [managedCatalogEntries]);

  const getOptionPresentation = useCallback(
    (modelId: string) =>
      resolveModelPresentation({
        modelId,
        catalogEntry: catalogEntryMap.get(modelId),
        pricingEntry: pricingLookup.get(modelId.toLowerCase()),
        lang: i18n.language,
        baseUrl: managedBaseUrl,
      }),
    [catalogEntryMap, pricingLookup, i18n.language, managedBaseUrl],
  );

  const query = searchTerm.trim().toLowerCase();
  const matchesOptionQuery = useCallback(
    (item: ModelConfigOption) => {
      if (!query) return true;
      if (item.id.toLowerCase().includes(query)) return true;
      const pres = getOptionPresentation(item.id);
      return (
        pres.description.toLowerCase().includes(query) ||
        pres.vendorName.toLowerCase().includes(query)
      );
    },
    [query, getOptionPresentation],
  );
  const visibleCodexModels = useMemo(
    () =>
      query
        ? groups.codexModels.filter(matchesOptionQuery)
        : groups.codexModels,
    [groups.codexModels, query, matchesOptionQuery],
  );
  const visibleExtendedModels = useMemo(
    () =>
      query
        ? groups.extendedModels.filter(matchesOptionQuery)
        : groups.extendedModels,
    [groups.extendedModels, query, matchesOptionQuery],
  );

  const unavailableSelectedIds = useMemo(
    () =>
      [...groups.codexModels, ...groups.extendedModels]
        .filter(
          (item) =>
            selectedIds.has(item.id) &&
            (item.unavailableInGroup || item.unsupported),
        )
        .map((item) => item.id),
    [groups.codexModels, groups.extendedModels, selectedIds],
  );

  const toggleModel = (modelId: string) => {
    dirtyRef.current = true;
    const next = new Set(selectedIds);
    if (next.has(modelId)) {
      next.delete(modelId);
      setSelectedIds(next);
      if (effectiveDefault === modelId) {
        setDraftDefault(
          pickReplacementDefault(
            Array.from(next),
            bootstrapDefaultModel,
            bootstrapModels,
          ),
        );
      }
    } else {
      next.add(modelId);
      setSelectedIds(next);
      if (!effectiveDefault) {
        setDraftDefault(modelId);
      }
    }
  };

  const handleSetDefault = (modelId: string) => {
    dirtyRef.current = true;
    const next = new Set(selectedIds);
    next.add(modelId);
    setSelectedIds(next);
    setDraftDefault(modelId);
  };

  const handleSelectAllCodex = () => {
    dirtyRef.current = true;
    const next = new Set(selectedIds);
    for (const item of visibleCodexModels) {
      if (!item.unsupported) {
        next.add(item.id);
      }
    }
    setSelectedIds(next);
    if (!effectiveDefault && next.size > 0) {
      setDraftDefault(
        pickReplacementDefault(
          Array.from(next),
          bootstrapDefaultModel,
          bootstrapModels,
        ),
      );
    }
  };

  const handleKeepDefaultOnlyCodex = () => {
    dirtyRef.current = true;
    const fallbackCodex = resolveDefaultCodexFallback(
      bootstrapDefaultModel,
      bootstrapModels,
      currentModelTrimmed,
    );
    const keepId =
      effectiveDefault && isCodexSeriesModel(effectiveDefault, bootstrapModels)
        ? effectiveDefault
        : fallbackCodex;
    const next = new Set<string>();
    for (const id of selectedIds) {
      if (!isCodexSeriesModel(id, bootstrapModels)) {
        next.add(id);
      }
    }
    if (keepId) {
      next.add(keepId);
    }
    setSelectedIds(next);
    if (!effectiveDefault || !next.has(effectiveDefault)) {
      setDraftDefault(
        keepId ||
          pickReplacementDefault(
            Array.from(next),
            bootstrapDefaultModel,
            bootstrapModels,
          ),
      );
    }
  };

  const handleSelectAllExtended = () => {
    dirtyRef.current = true;
    const next = new Set(selectedIds);
    for (const item of visibleExtendedModels) {
      if (!item.unsupported) {
        next.add(item.id);
      }
    }
    setSelectedIds(next);
    if (!effectiveDefault && next.size > 0) {
      setDraftDefault(Array.from(next)[0]);
    }
  };

  const handleClearExtended = () => {
    dirtyRef.current = true;
    const next = new Set<string>();
    for (const id of selectedIds) {
      if (isCodexSeriesModel(id, bootstrapModels)) {
        next.add(id);
      }
    }
    setSelectedIds(next);
    if (effectiveDefault && !next.has(effectiveDefault)) {
      setDraftDefault(
        pickReplacementDefault(
          Array.from(next),
          bootstrapDefaultModel,
          bootstrapModels,
        ),
      );
    }
  };

  const handleRemoveUnavailable = () => {
    if (unavailableSelectedIds.length === 0) return;
    dirtyRef.current = true;
    const removeSet = new Set(unavailableSelectedIds);
    const next = new Set<string>();
    for (const id of selectedIds) {
      if (!removeSet.has(id)) {
        next.add(id);
      }
    }
    setSelectedIds(next);
    if (effectiveDefault && !next.has(effectiveDefault)) {
      setDraftDefault(
        pickReplacementDefault(
          Array.from(next),
          bootstrapDefaultModel,
          bootstrapModels,
        ),
      );
    }
  };

  const reportSaveResult = async (res: OiOiSaveModelConfigView) => {
    if (res.routingError) {
      toast.warning(
        t("oioiAccount.modelConfigSavedRouteError", {
          error: res.routingError,
          defaultValue:
            "模型配置已保存，但模式切换失败：{{error}}（可在顶部手动切换路由或检查 15721 端口占用）",
        }),
      );
    } else if (res.routingAutoEnabled) {
      openCodexRestartReminder({
        summary: t("oioiAccount.modelConfigSavedAutoRoute", {
          model: res.currentModel,
          defaultValue:
            "已保存模型配置并自动开启路由模式（默认 {{model}}），请重启 Codex 客户端生效",
        }),
      });
    } else if (res.routingExited) {
      openCodexRestartReminder({
        summary: t("oioiAccount.modelConfigSavedExitedRoute", {
          model: res.currentModel,
          defaultValue:
            "已恢复默认 Codex 模型并切回直连模式（{{model}}），请重启 Codex 客户端生效",
        }),
      });
    } else if (res.catalogChanged) {
      openCodexRestartReminder({
        summary: t("oioiAccount.modelConfigSavedCatalog", {
          model: res.currentModel,
          defaultValue:
            "模型列表已保存（默认 {{model}}），请重启 Codex 客户端生效",
        }),
      });
    } else {
      openCodexRestartReminder({
        summary: t("oioiAccount.modelConfigSavedDefaultOnly", {
          model: res.currentModel,
          defaultValue: "默认模型已切换为 {{model}}",
        }),
      });
    }
    await onSaved(res);
    onOpenChange(false);
  };

  const handleSave = async () => {
    if (selectedIds.size === 0 || !effectiveDefault || saving) return;
    setSaving(true);
    try {
      const catalogModels = buildCatalogEntriesForSave({
        selectedIds: selectedList,
        defaultModel: effectiveDefault,
        existingEntries: managedCatalogEntries,
        baseUrl: managedBaseUrl,
        modelsDev: modelsDevRef.current,
        bootstrapModels,
      });

      const res = await oioiAccountApi.saveModelConfig({
        defaultModel: effectiveDefault,
        catalogModels,
        enableRouting: needsRouting && appMode === "direct",
        exitRouting: false,
      });
      await reportSaveResult(res);
    } catch (err) {
      toast.error(
        errorMessage(
          err,
          t("oioiAccount.modelConfigSaveFailed", {
            defaultValue: "保存模型配置失败",
          }),
        ),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSyncPlaza = async () => {
    if (fetchingUpstream || saving) return;
    const seq = ++fetchSeqRef.current;
    setFetchingUpstream(true);
    setFetchError(null);
    try {
      let pricingView: OiOiModelPricingView | null = null;
      if (typeof oioiAccountApi.listModelPricing === "function") {
        try {
          pricingView = await oioiAccountApi.listModelPricing();
        } catch {
          pricingView = null;
        }
      }
      if (seq !== fetchSeqRef.current) return;

      let fetchedForGroups = upstreamModels;
      if (pricingView) {
        lastFetchedGroupRef.current = currentGroup;
        setLastPricingView(pricingView);
        fetchedForGroups = extractPlazaModels(pricingView, {
          currentGroup,
          bootstrapModels,
        }).allGroupModels;
        setUpstreamModels(fetchedForGroups);
        setUpstreamLoaded(true);
      } else if (!upstreamLoaded || fetchedForGroups.length === 0) {
        fetchedForGroups = await oioiAccountApi.fetchModels();
        if (seq !== fetchSeqRef.current) return;
        lastFetchedGroupRef.current = currentGroup;
        setLastPricingView(null);
        setUpstreamModels(fetchedForGroups);
        setUpstreamLoaded(true);
      }

      const activePricing = pricingView ?? lastPricingView;
      let targetIds: string[] = [];
      let targetDefault = effectiveDefault;

      if (activePricing) {
        const resolvedTarget = resolvePlazaSyncedModels({
          pricing: activePricing,
          mode: appMode,
          currentGroup,
          currentModel: effectiveDefault || currentModelTrimmed,
          bootstrapDefaultModel,
          bootstrapModels,
        });
        if (resolvedTarget) {
          targetIds = resolvedTarget.modelIds;
          targetDefault = resolvedTarget.defaultModel;
        }
      } else {
        const nextGroups = buildModelConfigGroups({
          bootstrapModels,
          upstreamModels: fetchedForGroups,
          existingSelected: [],
          currentModel: currentModelTrimmed,
          upstreamLoaded: true,
        });
        targetIds =
          appMode === "direct"
            ? nextGroups.defaultCodexIds
            : [...nextGroups.codexModels, ...nextGroups.extendedModels]
                .filter((item) => !item.unsupported)
                .map((item) => item.id);
        targetDefault =
          effectiveDefault && targetIds.includes(effectiveDefault)
            ? effectiveDefault
            : pickReplacementDefault(
                targetIds,
                bootstrapDefaultModel,
                bootstrapModels,
              );
      }

      if (targetIds.length === 0) {
        toast.warning(
          t("oioiAccount.modelConfigSyncPlazaEmpty", {
            defaultValue: "模型广场暂无可同步的对话模型，保留当前已选列表",
          }),
        );
        return;
      }

      dirtyRef.current = true;
      setSelectedIds(new Set(targetIds));
      setDraftDefault(targetDefault);
      toast.success(
        t("oioiAccount.modelConfigSyncPlazaDone", {
          count: targetIds.length,
          defaultValue:
            "已按模型广场对齐 {{count}} 个模型，点击「保存配置」生效",
        }),
      );
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      toast.error(
        errorMessage(
          err,
          t("oioiAccount.modelConfigFetchFailed", {
            defaultValue: "拉取上游模型列表失败，当前显示本地缓存列表",
          }),
        ),
      );
    } finally {
      if (seq === fetchSeqRef.current) {
        setFetchingUpstream(false);
      }
    }
  };

  const handleResetDefault = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const fallbackDefault = resolveDefaultCodexFallback(
        bootstrapDefaultModel,
        bootstrapModels,
        currentModelTrimmed,
      );
      let resetCodexIds: string[] = [];
      if (lastPricingView) {
        const resolvedTarget = resolvePlazaSyncedModels({
          pricing: lastPricingView,
          mode: "direct",
          currentGroup,
          currentModel: fallbackDefault,
          bootstrapDefaultModel,
          bootstrapModels,
        });
        if (resolvedTarget) {
          resetCodexIds = resolvedTarget.modelIds;
        }
      } else if (groups.defaultCodexIds.length > 0) {
        resetCodexIds = groups.defaultCodexIds;
      }

      const resetDefault =
        fallbackDefault &&
        (resetCodexIds.length === 0 || resetCodexIds.includes(fallbackDefault))
          ? fallbackDefault
          : resetCodexIds[0] || fallbackDefault;

      const resetCatalog =
        resetCodexIds.length > 0
          ? buildCatalogEntriesForSave({
              selectedIds: resetCodexIds,
              defaultModel: resetDefault,
              existingEntries: managedCatalogEntries,
              baseUrl: managedBaseUrl,
              modelsDev: modelsDevRef.current,
              bootstrapModels,
            })
          : null;

      const res = await oioiAccountApi.saveModelConfig({
        defaultModel: resetDefault,
        catalogModels: resetCatalog,
        enableRouting: false,
        exitRouting: appMode !== "direct",
      });
      await reportSaveResult(res);
    } catch (err) {
      toast.error(
        errorMessage(
          err,
          t("oioiAccount.modelConfigSaveFailed", {
            defaultValue: "保存模型配置失败",
          }),
        ),
      );
    } finally {
      setSaving(false);
    }
  };

  const renderOptionRow = (option: ModelConfigOption) => {
    const isChecked = selectedIds.has(option.id);
    const isDefault = effectiveDefault === option.id;
    const presentation = getOptionPresentation(option.id);
    const pricingEntry = pricingLookup.get(option.id.toLowerCase());
    return (
      <div
        key={option.id}
        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 transition-colors ${
          isDefault
            ? "border-zinc-900/25 bg-zinc-900/[0.04] dark:border-white/25 dark:bg-white/[0.06]"
            : "border-black/[0.06] bg-white/80 hover:border-black/15 dark:border-white/[0.08] dark:bg-[#141414] dark:hover:border-white/20"
        }`}
      >
        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
          <Checkbox
            checked={isChecked}
            onCheckedChange={() => toggleModel(option.id)}
            aria-label={option.id}
          />
          <ModelBrandBadge
            modelId={option.id}
            pricingIcon={pricingEntry?.item.icon}
            vendorName={presentation.vendorName}
            ownerBy={pricingEntry?.item.ownerBy}
            size="sm"
          />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="truncate font-mono text-[12.5px] font-semibold text-fg-1">
                {option.id}
              </span>
              {presentation.contextLabel ? (
                <span className="shrink-0 rounded bg-black/[0.05] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-fg-2 dark:bg-white/10">
                  {presentation.contextLabel}
                </span>
              ) : null}
              {isDefault ? (
                <Badge
                  variant="outline"
                  className="shrink-0 border-zinc-900/25 bg-zinc-900 text-[10px] text-white dark:border-white/30 dark:bg-white dark:text-zinc-950"
                >
                  {t("oioiAccount.modelConfigBadgeDefault", {
                    defaultValue: "默认",
                  })}
                </Badge>
              ) : null}
              {option.unavailableInGroup ? (
                <Badge
                  variant="outline"
                  className="shrink-0 border-amber-500/40 bg-amber-500/10 text-[10px] text-amber-700 dark:text-amber-300"
                >
                  {t("oioiAccount.modelConfigBadgeUnavailable", {
                    defaultValue: "当前分组不可用",
                  })}
                </Badge>
              ) : null}
              {option.unsupported ? (
                <Badge
                  variant="outline"
                  className="shrink-0 border-destructive/40 bg-destructive/10 text-[10px] text-destructive"
                >
                  {t("oioiAccount.modelConfigBadgeUnsupported", {
                    defaultValue: "非对话模型",
                  })}
                </Badge>
              ) : null}
            </div>
            <p
              title={presentation.description}
              className="mt-0.5 line-clamp-1 text-[11px] text-fg-2"
            >
              {presentation.description}
            </p>
          </div>
        </label>

        {isDefault ? (
          <span className="inline-flex shrink-0 items-center gap-1 px-2 text-[11px] font-medium text-fg-2">
            <Check className="h-3 w-3" />
            {t("oioiAccount.modelConfigBadgeDefault", { defaultValue: "默认" })}
          </span>
        ) : (
          <button
            type="button"
            onClick={() => handleSetDefault(option.id)}
            className="shrink-0 rounded-full border border-zinc-200/80 bg-zinc-50 px-2.5 py-1 text-[11px] font-medium text-zinc-700 transition-colors hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-950 dark:border-white/[0.1] dark:bg-white/[0.05] dark:text-zinc-300 dark:hover:bg-white/[0.1]"
          >
            {t("oioiAccount.modelConfigSetDefault", {
              defaultValue: "设为默认",
            })}
          </button>
        )}
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader className="border-b border-black/[0.06] dark:border-white/[0.08]">
          <div className="flex items-start justify-between gap-3">
            <div>
              <DialogTitle className="flex items-center gap-2 text-base">
                <SlidersHorizontal className="h-4 w-4" />
                {t("oioiAccount.modelConfigDialogTitle", {
                  defaultValue: "Codex 模型配置",
                })}
              </DialogTitle>
              <p className="mt-1 text-xs text-fg-2">
                {t("oioiAccount.modelConfigDialogDesc", {
                  defaultValue:
                    "默认启用 Codex 系列；选择扩展模型保存后将自动开启路由模式。",
                })}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0 rounded-full"
                disabled={fetchingUpstream || saving}
                onClick={() => void handleSyncPlaza()}
              >
                <Sparkles className="me-1.5 h-3.5 w-3.5" />
                {t("oioiAccount.modelConfigSyncPlaza", {
                  defaultValue: "同步模型广场",
                })}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0 rounded-full"
                disabled={fetchingUpstream || saving}
                onClick={() => void refreshUpstreamModels(currentGroup)}
              >
                <RefreshCw
                  className={`me-1.5 h-3.5 w-3.5 ${fetchingUpstream ? "animate-spin" : ""}`}
                />
                {fetchingUpstream
                  ? t("oioiAccount.modelConfigRefreshing", {
                      defaultValue: "刷新中...",
                    })
                  : t("oioiAccount.modelConfigRefresh", {
                      defaultValue: "刷新列表",
                    })}
              </Button>
            </div>
          </div>
        </DialogHeader>

        {/* flex-auto + min-h-0 防止 macOS WebKit 下弹窗内容被压扁 */}
        <div className="flex-auto min-h-0 space-y-3 overflow-y-auto px-6 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <SearchField
              value={searchTerm}
              onValueChange={setSearchTerm}
              clearLabel={t("oioiAccount.modelConfigSearchClear", {
                defaultValue: "清空搜索",
              })}
              placeholder={t("oioiAccount.modelConfigSearchPlaceholder", {
                defaultValue: "搜索模型 ID（如 gpt-6、claude、gemini）",
              })}
              containerClassName="flex-1 min-w-[200px]"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-black/[0.06] bg-[#f9f9f8] px-3 py-2 text-[11.5px] text-fg-2 dark:border-white/[0.08] dark:bg-[#1c1c1c]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                {t("oioiAccount.modelConfigSummaryDefault", {
                  model: effectiveDefault || "-",
                  defaultValue: "默认模型: {{model}}",
                })}
              </span>
              <span>
                {t("oioiAccount.modelConfigSummarySelected", {
                  count: selectedIds.size,
                  defaultValue: "已选 {{count}} 个",
                })}
              </span>
              {currentGroup ? (
                <span className="font-mono">
                  {t("oioiAccount.modelConfigSummaryGroup", {
                    group: currentGroup,
                    defaultValue: "分组: {{group}}",
                  })}
                </span>
              ) : null}
            </div>
            {groups.filteredOutCount > 0 ? (
              <span className="text-[11px] text-fg-3">
                {t("oioiAccount.modelConfigFilteredHint", {
                  count: groups.filteredOutCount,
                  defaultValue: "已过滤 {{count}} 个非对话模型",
                })}
              </span>
            ) : null}
          </div>

          {unavailableSelectedIds.length > 0 ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {t("oioiAccount.modelConfigUnavailableSummary", {
                    count: unavailableSelectedIds.length,
                    defaultValue:
                      "有 {{count}} 个已选模型在当前分组不可用或不受支持",
                  })}
                </span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 rounded-full border-amber-500/40 bg-white/80 px-2.5 text-[11px] dark:bg-black/30"
                onClick={handleRemoveUnavailable}
              >
                {t("oioiAccount.modelConfigRemoveUnavailable", {
                  defaultValue: "一键移除不可用项",
                })}
              </Button>
            </div>
          ) : null}

          {fetchError ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
              <div className="flex min-w-0 items-center gap-2">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{fetchError}</span>
              </div>
              <button
                type="button"
                onClick={() => void refreshUpstreamModels(currentGroup)}
                className="shrink-0 font-medium underline underline-offset-2"
              >
                {t("oioiAccount.modelConfigRetry", { defaultValue: "重试" })}
              </button>
            </div>
          ) : null}

          {/* Codex 系列 */}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h4 className="text-xs font-semibold text-fg-1">
                  {t("oioiAccount.modelConfigGroupCodex", {
                    defaultValue: "Codex 系列",
                  })}
                </h4>
                <Badge variant="outline" className="font-mono text-[10px]">
                  {visibleCodexModels.length}
                </Badge>
              </div>
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={handleSelectAllCodex}
                  className="text-fg-2 transition-colors hover:text-fg-1"
                >
                  {t("oioiAccount.modelConfigSelectAll", {
                    defaultValue: "全选",
                  })}
                </button>
                <span className="text-fg-3">·</span>
                <button
                  type="button"
                  onClick={handleKeepDefaultOnlyCodex}
                  className="text-fg-2 transition-colors hover:text-fg-1"
                >
                  {t("oioiAccount.modelConfigKeepDefaultOnly", {
                    defaultValue: "仅留默认",
                  })}
                </button>
              </div>
            </div>

            {visibleCodexModels.length > 0 ? (
              <div className="space-y-1.5">
                {visibleCodexModels.map(renderOptionRow)}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-black/10 px-3 py-3 text-center text-xs text-fg-3 dark:border-white/10">
                {t("oioiAccount.modelConfigEmptyMatch", {
                  defaultValue: "暂无匹配的模型",
                })}
              </div>
            )}
          </section>

          {/* 扩展模型 */}
          <section className="space-y-2 pt-1">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h4 className="text-xs font-semibold text-fg-1">
                  {t("oioiAccount.modelConfigGroupExtended", {
                    defaultValue: "扩展模型",
                  })}
                </h4>
                <Badge variant="outline" className="font-mono text-[10px]">
                  {visibleExtendedModels.length}
                </Badge>
                <span className="text-[11px] text-fg-3">
                  {t("oioiAccount.modelConfigGroupExtendedHint", {
                    defaultValue: "需路由模式",
                  })}
                </span>
              </div>
              {visibleExtendedModels.length > 0 ? (
                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={handleSelectAllExtended}
                    className="text-fg-2 transition-colors hover:text-fg-1"
                  >
                    {t("oioiAccount.modelConfigSelectAll", {
                      defaultValue: "全选",
                    })}
                  </button>
                  <span className="text-fg-3">·</span>
                  <button
                    type="button"
                    onClick={handleClearExtended}
                    className="text-fg-2 transition-colors hover:text-fg-1"
                  >
                    {t("oioiAccount.modelConfigClearGroup", {
                      defaultValue: "清空",
                    })}
                  </button>
                </div>
              ) : null}
            </div>

            {visibleExtendedModels.length > 0 ? (
              <div className="space-y-1.5">
                {visibleExtendedModels.map(renderOptionRow)}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-black/10 px-3 py-3 text-center text-xs text-fg-3 dark:border-white/10">
                {t("oioiAccount.modelConfigEmptyMatch", {
                  defaultValue: "暂无匹配的模型",
                })}
              </div>
            )}
          </section>
        </div>

        {/* Footer 提示条 + 按钮 */}
        <div className="border-t border-black/[0.06] px-6 pt-3 dark:border-white/[0.08]">
          {needsRouting && appMode === "direct" ? (
            <div className="mb-3 flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                {t("oioiAccount.modelConfigAutoRouteNotice", {
                  defaultValue: applyEditionBrand(
                    "已包含扩展模型，保存后将自动开启路由模式（需保持 OiOi-Codex 后台运行，并重启 Codex 客户端生效）",
                  ),
                })}
              </span>
            </div>
          ) : !needsRouting && appMode !== "direct" && hadExtendedInitially ? (
            <div className="mb-3 flex items-start gap-2 rounded-xl border border-black/[0.08] bg-[#f9f9f8] px-3 py-2 text-xs text-fg-2 dark:border-white/[0.08] dark:bg-[#1c1c1c]">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                {t("oioiAccount.modelConfigKeepRouteNotice", {
                  defaultValue:
                    "当前路由模式将保持不变；如需切回直连，可点击左下角恢复默认",
                })}
              </span>
            </div>
          ) : catalogWillChange ? (
            <div className="mb-3 flex items-start gap-2 rounded-xl border border-black/[0.08] bg-[#f9f9f8] px-3 py-2 text-xs text-fg-2 dark:border-white/[0.08] dark:bg-[#1c1c1c]">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                {t("oioiAccount.modelConfigRestartNotice", {
                  defaultValue: "修改模型列表后需重启 Codex 客户端生效",
                })}
              </span>
            </div>
          ) : null}
        </div>

        <DialogFooter className="justify-between pt-0">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="rounded-full text-xs text-fg-2 hover:text-fg-1"
            disabled={saving}
            onClick={() => void handleResetDefault()}
          >
            <RotateCcw className="me-1.5 h-3.5 w-3.5" />
            {appMode !== "direct"
              ? t("oioiAccount.modelConfigResetAndExitRouting", {
                  defaultValue: "恢复默认并切回直连",
                })
              : t("oioiAccount.modelConfigResetDefault", {
                  defaultValue: "恢复默认",
                })}
          </Button>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-full"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              {t("oioiAccount.modelConfigCancel", { defaultValue: "取消" })}
            </Button>
            <Button
              type="button"
              size="sm"
              className="rounded-full"
              disabled={selectedIds.size === 0 || !effectiveDefault || saving}
              onClick={() => void handleSave()}
            >
              {saving
                ? t("oioiAccount.modelConfigSaving", {
                    defaultValue: "保存中...",
                  })
                : t("oioiAccount.modelConfigSave", {
                    defaultValue: "保存配置",
                  })}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
