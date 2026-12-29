import {
  buildCatalogEntriesForSave,
  getCachedModelsDev,
  hasCatalogReasoningUpgrade,
  peekCachedModelsDev,
  resolvePlazaSyncedModels,
  sameModelIdSet,
} from "@/components/oioi/modelConfigUtils";
import { OIOI_MANAGED_PROVIDER_ID } from "@/components/providers/codexModeDisplay";
import {
  oioiAccountApi,
  type OiOiModelPricingView,
} from "@/lib/api/oioiAccount";
import { providersApi } from "@/lib/api/providers";
import { proxyApi } from "@/lib/api/proxy";
import type { CodexCatalogModel } from "@/types";
import type { AppMode } from "@/types/proxy";
import {
  extractCodexBaseUrl,
  extractCodexModelName,
} from "@/utils/codexConfigUtils";

export interface CachedOiOiModelSyncContext {
  currentGroup?: string;
  defaultModel?: string;
  models?: string[];
  baseUrl?: string;
}

export interface SyncManagedModelsOptions {
  mode?: AppMode;
  currentGroup?: string;
  currentModel?: string;
  bootstrapDefaultModel?: string;
  bootstrapModels?: string[];
  baseUrl?: string;
  preserveActiveProvider?: boolean;
  preferCachedPricing?: boolean;
  force?: boolean;
}

export type SyncManagedModelsSkippedReason =
  | "api-unavailable"
  | "no-managed-provider"
  | "plaza-unavailable"
  | "empty-plaza"
  | "superseded"
  | "save-failed";

export interface SyncManagedModelsResult {
  synced: boolean;
  changed: boolean;
  currentModel?: string;
  modelIds?: string[];
  addedCount?: number;
  removedCount?: number;
  skippedReason?: SyncManagedModelsSkippedReason;
}

const PRICING_CACHE_TTL_MS = 5 * 60 * 1000;

let cachedBootstrapContext: CachedOiOiModelSyncContext = {};
let cachedPricing: { data: OiOiModelPricingView; fetchedAt: number } | null =
  null;
let inFlightPricingPromise: Promise<OiOiModelPricingView | null> | null = null;
let latestSyncSeq = 0;

export function peekCachedOiOiModelPricing(): OiOiModelPricingView | null {
  if (
    cachedPricing &&
    Date.now() - cachedPricing.fetchedAt < PRICING_CACHE_TTL_MS
  ) {
    return cachedPricing.data;
  }
  return cachedPricing?.data ?? null;
}

export async function getCachedOiOiModelPricing(options?: {
  force?: boolean;
}): Promise<OiOiModelPricingView | null> {
  if (typeof oioiAccountApi?.listModelPricing !== "function") {
    return null;
  }
  if (
    !options?.force &&
    cachedPricing &&
    Date.now() - cachedPricing.fetchedAt < PRICING_CACHE_TTL_MS
  ) {
    return cachedPricing.data;
  }
  if (inFlightPricingPromise && !options?.force) {
    return inFlightPricingPromise;
  }

  const requestSeq = latestSyncSeq;
  const promise = oioiAccountApi
    .listModelPricing()
    .then((data) => {
      if (requestSeq === latestSyncSeq && data) {
        cachedPricing = { data, fetchedAt: Date.now() };
      }
      return data ?? null;
    })
    .catch(() => null)
    .finally(() => {
      if (inFlightPricingPromise === promise) {
        inFlightPricingPromise = null;
      }
    });

  inFlightPricingPromise = promise;
  return promise;
}

export function setOiOiModelSyncContext(
  next: CachedOiOiModelSyncContext,
): void {
  cachedBootstrapContext = {
    currentGroup:
      next.currentGroup !== undefined
        ? next.currentGroup
        : cachedBootstrapContext.currentGroup,
    defaultModel:
      next.defaultModel !== undefined
        ? next.defaultModel
        : cachedBootstrapContext.defaultModel,
    models:
      next.models !== undefined ? next.models : cachedBootstrapContext.models,
    baseUrl:
      next.baseUrl !== undefined
        ? next.baseUrl
        : cachedBootstrapContext.baseUrl,
  };
}

export function clearOiOiModelSyncContext(): void {
  cachedBootstrapContext = {};
  cachedPricing = null;
  inFlightPricingPromise = null;
  latestSyncSeq += 1;
}

export async function syncManagedCodexModelsFromPlaza(
  options?: SyncManagedModelsOptions,
): Promise<SyncManagedModelsResult> {
  const seq = ++latestSyncSeq;

  if (
    typeof oioiAccountApi?.listModelPricing !== "function" ||
    typeof oioiAccountApi?.saveModelConfig !== "function" ||
    typeof providersApi?.getAll !== "function"
  ) {
    return {
      synced: false,
      changed: false,
      skippedReason: "api-unavailable",
    };
  }

  const providers = await providersApi.getAll("codex").catch(() => null);
  const managedProvider = providers?.[OIOI_MANAGED_PROVIDER_ID];
  if (!managedProvider) {
    return {
      synced: false,
      changed: false,
      skippedReason: "no-managed-provider",
    };
  }

  let effectiveMode: AppMode | undefined = options?.mode;
  if (!effectiveMode && typeof proxyApi?.getAppMode === "function") {
    const modeView = await proxyApi.getAppMode("codex").catch(() => null);
    effectiveMode = modeView?.mode;
  }
  const resolvedMode: AppMode = effectiveMode ?? "direct";

  const modelsDev = peekCachedModelsDev();
  if (!modelsDev) {
    void getCachedModelsDev();
  }

  const hasFreshCachedPricing = Boolean(
    options?.preferCachedPricing &&
      cachedPricing &&
      Date.now() - cachedPricing.fetchedAt < PRICING_CACHE_TTL_MS,
  );
  const pricingResult = hasFreshCachedPricing
    ? cachedPricing!.data
    : await oioiAccountApi.listModelPricing().catch(() => null);

  if (seq !== latestSyncSeq) {
    return {
      synced: false,
      changed: false,
      skippedReason: "superseded",
    };
  }

  if (!pricingResult) {
    return {
      synced: false,
      changed: false,
      skippedReason: "plaza-unavailable",
    };
  }

  if (!hasFreshCachedPricing) {
    cachedPricing = { data: pricingResult, fetchedAt: Date.now() };
  }

  const cfg = managedProvider.settingsConfig?.config;
  const providerModel =
    typeof cfg === "string" ? (extractCodexModelName(cfg) ?? "").trim() : "";
  const providerBaseUrl =
    typeof cfg === "string" ? extractCodexBaseUrl(cfg)?.trim() : undefined;

  const rawCatalogModels = (
    managedProvider.settingsConfig as
      | { modelCatalog?: { models?: CodexCatalogModel[] } }
      | undefined
  )?.modelCatalog?.models;
  const existingEntries: CodexCatalogModel[] = Array.isArray(rawCatalogModels)
    ? rawCatalogModels.filter((item): item is CodexCatalogModel =>
        Boolean(item && typeof item.model === "string" && item.model.trim()),
      )
    : [];
  const existingIds = Array.from(
    new Set(existingEntries.map((item) => item.model.trim()).filter(Boolean)),
  );

  const effectiveCurrentModel = options?.currentModel?.trim() || providerModel;
  const currentGroup =
    options?.currentGroup?.trim() ??
    cachedBootstrapContext.currentGroup?.trim() ??
    "";
  const bootstrapDefaultModel =
    options?.bootstrapDefaultModel?.trim() ??
    cachedBootstrapContext.defaultModel?.trim() ??
    "";
  const bootstrapModels =
    options?.bootstrapModels ?? cachedBootstrapContext.models ?? [];
  const baseUrl =
    options?.baseUrl?.trim() ||
    providerBaseUrl ||
    cachedBootstrapContext.baseUrl?.trim();

  const target = resolvePlazaSyncedModels({
    pricing: pricingResult,
    mode: resolvedMode,
    currentGroup,
    currentModel: effectiveCurrentModel,
    bootstrapDefaultModel,
    bootstrapModels,
  });

  if (!target) {
    return {
      synced: false,
      changed: false,
      skippedReason: "empty-plaza",
    };
  }

  const existingSet = new Set(existingIds);
  const targetSet = new Set(target.modelIds);
  const addedCount = target.modelIds.filter(
    (id) => !existingSet.has(id),
  ).length;
  const removedCount = existingIds.filter((id) => !targetSet.has(id)).length;

  const entries = buildCatalogEntriesForSave({
    selectedIds: target.modelIds,
    defaultModel: target.defaultModel,
    existingEntries,
    baseUrl,
    modelsDev,
    bootstrapModels,
  });
  const reasoningUpgraded = hasCatalogReasoningUpgrade(
    existingEntries,
    entries,
  );

  const sameSet =
    existingIds.length > 0 && sameModelIdSet(existingIds, target.modelIds);
  if (
    !options?.force &&
    sameSet &&
    effectiveCurrentModel === target.defaultModel &&
    !reasoningUpgraded
  ) {
    return {
      synced: true,
      changed: false,
      currentModel: effectiveCurrentModel,
      modelIds: target.modelIds,
      addedCount: 0,
      removedCount: 0,
    };
  }

  if (seq !== latestSyncSeq) {
    return {
      synced: false,
      changed: false,
      skippedReason: "superseded",
    };
  }

  try {
    const saved = await oioiAccountApi.saveModelConfig({
      defaultModel: target.defaultModel,
      catalogModels: entries,
      enableRouting: false,
      exitRouting: false,
      preserveActiveProvider: options?.preserveActiveProvider ?? true,
    });

    return {
      synced: true,
      changed:
        saved.catalogChanged ||
        effectiveCurrentModel !== saved.currentModel ||
        addedCount > 0 ||
        removedCount > 0,
      currentModel: saved.currentModel,
      modelIds: saved.catalogModels,
      addedCount,
      removedCount,
    };
  } catch {
    return {
      synced: false,
      changed: false,
      skippedReason: "save-failed",
    };
  }
}
