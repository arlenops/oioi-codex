import {
  CODEX_REASONING_LEVELS,
  DEFAULT_CODEX_ULTRA_REASONING_LEVELS,
  ensureCodexUltraReasoningLevels,
  fillCodexCatalogModel,
} from "@/components/providers/forms/modelMetadataFill";
import { codexPresetModelSources } from "@/config/presetModelMetadata";
import type {
  OiOiModelPricingView,
  OiOiPricingModelItem,
} from "@/lib/api/oioiAccount";
import { isGptModelId, resolveModelMetadata } from "@/lib/modelMetadata";
import { fetchModelsDev, type ModelsDevResponse } from "@/lib/modelsDev";
import type { CodexCatalogModel } from "@/types";
import type { AppMode } from "@/types/proxy";

export {
  CODEX_REASONING_LEVELS,
  DEFAULT_CODEX_ULTRA_REASONING_LEVELS,
  ensureCodexUltraReasoningLevels,
};

const MODELS_DEV_TTL_MS = 60 * 60 * 1000;
const MODELS_DEV_FAILURE_COOLDOWN_MS = 5 * 60 * 1000;
const FALLBACK_BASE_URL = "https://api.oioibot.com/v1";

const UNSUPPORTED_MODEL_PATTERN =
  /(?:^|[-_.])(?:images?|dall-e|dalle|flux|midjourney|mj|ideogram|imagen|recraft|sdxl|stable-diffusion|seedream|kolors|wanx|cogview|banana|nanobanana|embeddings?|embed|bge|tts|whisper|transcribe|transcription|speech|realtime|suno|udio|audio|moderation|rerank|reranker|sora|veo|kling|runway|video|luma|pika|hailuo|vidu)(?:$|[-_.0-9])/;

const GPT_IMAGE_MODEL_PATTERN =
  /^(?:chatgpt-image|gpt-image|dall-e|dalle)(?:$|[-_.0-9])/;

const EXPLICIT_EXTENDED_FAMILY_PATTERN =
  /^(?:claude|gemini|gemma|deepseek|qwen|qwq|glm|chatglm|kimi|moonshot|minimax|grok|llama|mistral|mixtral|codestral|devstral|mimo|doubao|seed|hunyuan|ernie|yi|step|command|sonar|nova|amazon|cohere|jamba)(?:$|[-_.0-9])/;

const CODEX_SERIES_HINT_PATTERN = /(?:^|[-_.])codex(?:$|[-_.0-9])/;
const OPENAI_O_SERIES_PATTERN = /^o[134](?:$|-)/;

function stripVendorPrefix(modelId: string): string {
  const trimmed = modelId.trim().toLowerCase();
  const slash = trimmed.lastIndexOf("/");
  return slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
}

/**
 * 判断模型是否为 Codex 中不可直接用于文本/工具对话的非对话模型（生图/向量/语音/审核/视频等）。
 */
export function isUnsupportedCodexModel(modelId: string): boolean {
  const base = stripVendorPrefix(modelId);
  if (!base) return false;
  return UNSUPPORTED_MODEL_PATTERN.test(base);
}

/**
 * 判断模型是否为内置生图 Skill 支持的 GPT / OpenAI 系列绘图模型。
 */
export function isGptImageModel(modelId: string): boolean {
  const base = stripVendorPrefix(modelId);
  if (!base) return false;
  return GPT_IMAGE_MODEL_PATTERN.test(base);
}

/**
 * 判断模型是否应在 OiOi-Codex 客户端总览中隐藏：
 * 过滤所有 Codex 不兼容模型（如 banana、Gemini 生图、Imagen、音频/视频/向量模型），
 * 仅保留对话模型以及内置生图 Skill 可用的 GPT 绘图模型。
 */
export function isHiddenOiOiModel(modelId: string): boolean {
  return isUnsupportedCodexModel(modelId) && !isGptImageModel(modelId);
}

/**
 * 判定模型是否属于 Codex / OpenAI 默认直连系列：
 * - 明确第三方家族（Claude / Gemini / DeepSeek / Grok 等）即使在 bootstrap.models 中出现也归为扩展模型；
 * - GPT / Codex / o1 / o3 / o4 按名称规则识别为 Codex 系列；
 * - 其他自定义别名若在后端下发的 bootstrap.models 中则视为 Codex 系列。
 */
export function isCodexSeriesModel(
  modelId: string,
  bootstrapModels?: readonly string[],
): boolean {
  const trimmed = modelId.trim();
  if (!trimmed) return false;

  const base = stripVendorPrefix(trimmed);
  if (EXPLICIT_EXTENDED_FAMILY_PATTERN.test(base)) {
    return false;
  }
  if (
    isGptModelId(trimmed) ||
    CODEX_SERIES_HINT_PATTERN.test(base) ||
    OPENAI_O_SERIES_PATTERN.test(base)
  ) {
    return true;
  }

  const normalized = trimmed.toLowerCase();
  return (bootstrapModels ?? []).some(
    (item) => item.trim().toLowerCase() === normalized,
  );
}

export function requiresRoutingForSelection(
  selectedModels: readonly string[],
  defaultModel: string,
  bootstrapModels?: readonly string[],
): boolean {
  if (
    defaultModel.trim() &&
    !isCodexSeriesModel(defaultModel, bootstrapModels)
  ) {
    return true;
  }
  return selectedModels.some(
    (modelId) =>
      modelId.trim() && !isCodexSeriesModel(modelId, bootstrapModels),
  );
}

export interface ModelConfigOption {
  id: string;
  isCodexSeries: boolean;
  unsupported: boolean;
  unavailableInGroup: boolean;
}

export interface ModelConfigGroups {
  codexModels: ModelConfigOption[];
  extendedModels: ModelConfigOption[];
  filteredOutCount: number;
  defaultCodexIds: string[];
}

export function buildModelConfigGroups({
  bootstrapModels,
  upstreamModels,
  existingSelected,
  currentModel,
  upstreamLoaded,
}: {
  bootstrapModels: readonly string[];
  upstreamModels: readonly string[];
  existingSelected: readonly string[];
  currentModel?: string;
  upstreamLoaded: boolean;
}): ModelConfigGroups {
  const selectedSet = new Set(
    existingSelected.map((item) => item.trim()).filter(Boolean),
  );
  const availableSet = new Set(
    [...bootstrapModels, ...upstreamModels]
      .map((item) => item.trim())
      .filter(Boolean),
  );

  const seen = new Set<string>();
  const candidates: string[] = [];
  for (const raw of [
    ...bootstrapModels,
    ...existingSelected,
    currentModel ?? "",
    ...upstreamModels,
  ]) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    candidates.push(trimmed);
  }

  const codexModels: ModelConfigOption[] = [];
  const extendedModels: ModelConfigOption[] = [];
  const defaultCodexIds: string[] = [];
  let filteredOutCount = 0;

  for (const id of candidates) {
    const unsupported = isUnsupportedCodexModel(id);
    const isSelected = selectedSet.has(id);
    if (unsupported && !isSelected) {
      filteredOutCount += 1;
      continue;
    }

    const isCodexSeries = isCodexSeriesModel(id, bootstrapModels);
    const unavailableInGroup =
      upstreamLoaded &&
      upstreamModels.length > 0 &&
      isSelected &&
      !availableSet.has(id);

    const option: ModelConfigOption = {
      id,
      isCodexSeries,
      unsupported,
      unavailableInGroup,
    };

    if (isCodexSeries) {
      codexModels.push(option);
      if (!unsupported) {
        defaultCodexIds.push(id);
      }
    } else {
      extendedModels.push(option);
    }
  }

  return {
    codexModels,
    extendedModels,
    filteredOutCount,
    defaultCodexIds,
  };
}

export function sameModelIdSet(
  a: readonly string[],
  b: readonly string[],
): boolean {
  const setA = new Set(a.map((item) => item.trim()).filter(Boolean));
  const setB = new Set(b.map((item) => item.trim()).filter(Boolean));
  if (setA.size !== setB.size) return false;
  for (const item of setA) {
    if (!setB.has(item)) return false;
  }
  return true;
}

export function catalogReasoningLevelsEqual(
  a?: readonly string[],
  b?: readonly string[],
): boolean {
  const listA = a ?? [];
  const listB = b ?? [];
  if (listA.length !== listB.length) return false;
  return listA.every((item, idx) => item === listB[idx]);
}

export function hasCatalogReasoningUpgrade(
  existingEntries: readonly CodexCatalogModel[],
  nextEntries: readonly CodexCatalogModel[],
): boolean {
  const existingById = new Map<string, CodexCatalogModel>();
  for (const entry of existingEntries) {
    const id = entry.model?.trim();
    if (id && !existingById.has(id)) {
      existingById.set(id, entry);
    }
  }
  return nextEntries.some((next) => {
    const id = next.model?.trim();
    if (!id) return false;
    const prev = existingById.get(id);
    if (!prev) return true;
    return !catalogReasoningLevelsEqual(
      prev.reasoningLevels,
      next.reasoningLevels,
    );
  });
}

export function buildCatalogEntriesForSave({
  selectedIds,
  defaultModel,
  existingEntries,
  baseUrl,
  modelsDev,
  bootstrapModels,
}: {
  selectedIds: readonly string[];
  defaultModel: string;
  existingEntries?: readonly CodexCatalogModel[];
  baseUrl?: string;
  modelsDev?: ModelsDevResponse;
  bootstrapModels?: readonly string[];
}): CodexCatalogModel[] {
  const existingById = new Map<string, CodexCatalogModel>();
  for (const entry of existingEntries ?? []) {
    const id = entry.model?.trim();
    if (id && !existingById.has(id)) {
      existingById.set(id, entry);
    }
  }

  const orderedIds: string[] = [];
  const seen = new Set<string>();
  const trimmedDefault = defaultModel.trim();
  if (trimmedDefault) {
    seen.add(trimmedDefault);
    orderedIds.push(trimmedDefault);
  }
  for (const rawId of selectedIds) {
    const id = rawId.trim();
    if (id && !seen.has(id)) {
      seen.add(id);
      orderedIds.push(id);
    }
  }

  const effectiveBaseUrl = baseUrl?.trim() || FALLBACK_BASE_URL;
  const presets = codexPresetModelSources();

  return orderedIds.map((id) => {
    const existing = existingById.get(id);
    const baseRow: CodexCatalogModel = {
      ...(existing ?? {}),
      model: id,
      displayName: existing?.displayName?.trim() || id,
    };

    const metadata = resolveModelMetadata(id, {
      baseUrl: effectiveBaseUrl,
      presets,
      modelsDev,
    });
    const row = metadata
      ? fillCodexCatalogModel(baseRow, metadata, CODEX_REASONING_LEVELS)
      : baseRow;

    if (
      isCodexSeriesModel(id, bootstrapModels) &&
      !isUnsupportedCodexModel(id) &&
      metadata?.reasoning !== false
    ) {
      const upgradedLevels = ensureCodexUltraReasoningLevels(
        row.reasoningLevels,
        CODEX_REASONING_LEVELS,
      );
      if (upgradedLevels && upgradedLevels.length > 0) {
        return {
          ...row,
          reasoningLevels: upgradedLevels,
        };
      }
    }

    return row;
  });
}

let modelsDevCache: { data: ModelsDevResponse; fetchedAt: number } | null =
  null;
let modelsDevFailedAt: number | null = null;
let modelsDevPending: Promise<ModelsDevResponse | undefined> | null = null;

export function peekCachedModelsDev(): ModelsDevResponse | undefined {
  if (
    modelsDevCache &&
    Date.now() - modelsDevCache.fetchedAt < MODELS_DEV_TTL_MS
  ) {
    return modelsDevCache.data;
  }
  return undefined;
}

export function clearCachedModelsDev(): void {
  modelsDevCache = null;
  modelsDevFailedAt = null;
  modelsDevPending = null;
}

export async function getCachedModelsDev(): Promise<
  ModelsDevResponse | undefined
> {
  const cached = peekCachedModelsDev();
  if (cached) {
    return cached;
  }
  if (
    modelsDevFailedAt !== null &&
    Date.now() - modelsDevFailedAt < MODELS_DEV_FAILURE_COOLDOWN_MS
  ) {
    return undefined;
  }
  if (modelsDevPending) {
    return modelsDevPending;
  }
  modelsDevPending = fetchModelsDev()
    .then((data) => {
      modelsDevCache = { data, fetchedAt: Date.now() };
      modelsDevFailedAt = null;
      return data;
    })
    .catch(() => {
      modelsDevFailedAt = Date.now();
      return undefined;
    })
    .finally(() => {
      modelsDevPending = null;
    });
  return modelsDevPending;
}

const NON_CHAT_ENDPOINT_TYPES = new Set([
  "image-generation",
  "images",
  "midjourney",
  "midjourney-proxy",
  "suno",
  "kling",
  "video",
  "openai-video",
  "audio",
  "tts",
  "whisper",
  "embeddings",
  "rerank",
  "jina-rerank",
  "moderation",
]);

/**
 * 判断模型支持的端点类型是否全部属于非对话类（生图/音视频/向量/重排/审核）。
 * 未声明端点类型或至少包含 1 个对话兼容端点时返回 false。
 */
export function isNonChatEndpointTypes(
  supportedEndpointTypes?: readonly string[],
): boolean {
  const normalized = (supportedEndpointTypes ?? [])
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  if (normalized.length === 0) return false;
  return normalized.every((endpoint) => NON_CHAT_ENDPOINT_TYPES.has(endpoint));
}

export function matchesPlazaGroup(
  item: OiOiPricingModelItem,
  currentGroup: string | undefined,
  autoGroups: readonly string[],
): boolean {
  const group = currentGroup?.trim() ?? "";
  if (!group || group === "all") return true;
  const enabled = (item.enableGroups ?? [])
    .map((g) => g.trim())
    .filter(Boolean);
  if (group === "auto") {
    return (
      autoGroups.length === 0 ||
      enabled.includes("auto") ||
      enabled.some((g) => autoGroups.includes(g))
    );
  }
  return enabled.includes(group);
}

export interface PlazaModelsExtraction {
  allGroupModels: string[];
  chatModels: string[];
  codexModels: string[];
  thirdPartyModels: string[];
}

function isPlazaChatCandidate(
  item: OiOiPricingModelItem,
  trimmedId: string,
): boolean {
  return (
    !isUnsupportedCodexModel(trimmedId) &&
    !isNonChatEndpointTypes(item.supportedEndpointTypes)
  );
}

/**
 * 从 New API 模型广场返回数据中提取当前分组可用的有序模型集合：
 * - 按 recommendedOrder -> requestOrder -> tokenOrder -> 原始顺序排序并去重；
 * - 优先按当前用户分组筛选；若分组匹配不到任何可用对话模型，降级回全站模型列表；
 * - 自动排除生图/音视频/向量等非对话模型及纯非对话端点；
 * - 拆分 Codex/OpenAI 直连系列与第三方扩展对话模型。
 */
export function extractPlazaModels(
  pricing: OiOiModelPricingView,
  options?: {
    currentGroup?: string;
    bootstrapModels?: readonly string[];
  },
): PlazaModelsExtraction {
  const rankMap = new Map<string, number>();
  for (const orderList of [
    pricing.recommendedOrder ?? [],
    pricing.requestOrder ?? [],
    pricing.tokenOrder ?? [],
  ]) {
    for (const rawId of orderList) {
      const id = rawId.trim();
      if (id && !rankMap.has(id)) {
        rankMap.set(id, rankMap.size);
      }
    }
  }

  const deduped: Array<{
    item: OiOiPricingModelItem;
    id: string;
    rank: number;
    index: number;
  }> = [];
  const seen = new Set<string>();
  for (const [index, item] of (pricing.models ?? []).entries()) {
    const id = item.modelName?.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    deduped.push({
      item,
      id,
      rank: rankMap.get(id) ?? Number.MAX_SAFE_INTEGER,
      index,
    });
  }

  deduped.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.index - b.index;
  });

  const autoGroups = pricing.autoGroups ?? [];
  const groupMatched = deduped.filter((entry) =>
    matchesPlazaGroup(entry.item, options?.currentGroup, autoGroups),
  );
  const hasChatInGroup = groupMatched.some((entry) =>
    isPlazaChatCandidate(entry.item, entry.id),
  );
  const sourceEntries = hasChatInGroup ? groupMatched : deduped;

  const allGroupModels: string[] = [];
  const chatModels: string[] = [];
  const codexModels: string[] = [];
  const thirdPartyModels: string[] = [];

  for (const entry of sourceEntries) {
    allGroupModels.push(entry.id);
    if (!isPlazaChatCandidate(entry.item, entry.id)) {
      continue;
    }
    chatModels.push(entry.id);
    if (isCodexSeriesModel(entry.id, options?.bootstrapModels)) {
      codexModels.push(entry.id);
    } else {
      thirdPartyModels.push(entry.id);
    }
  }

  return {
    allGroupModels,
    chatModels,
    codexModels,
    thirdPartyModels,
  };
}

export interface ResolvedPlazaSyncTarget {
  modelIds: string[];
  defaultModel: string;
  codexCount: number;
  thirdPartyCount: number;
}

/**
 * 计算模型广场强制对账的目标模型集合与默认模型：
 * - 广场为空（或无合法对话模型）时返回 null，避免误删本地配置；
 * - direct 模式仅同步 Codex 系列（无 Codex 项时安全回退 bootstrapModels）；
 * - route / stack 模式同步全部 Codex 系列 + 全部第三方对话模型。
 */
export function resolvePlazaSyncedModels(params: {
  pricing: OiOiModelPricingView;
  mode: AppMode;
  currentGroup?: string;
  currentModel?: string;
  bootstrapDefaultModel?: string;
  bootstrapModels?: readonly string[];
}): ResolvedPlazaSyncTarget | null {
  const {
    pricing,
    mode,
    currentGroup,
    currentModel,
    bootstrapDefaultModel,
    bootstrapModels,
  } = params;

  const extracted = extractPlazaModels(pricing, {
    currentGroup,
    bootstrapModels,
  });
  if (extracted.chatModels.length === 0) {
    return null;
  }

  let targetIds: string[];
  if (mode === "direct") {
    if (extracted.codexModels.length > 0) {
      targetIds = extracted.codexModels;
    } else {
      const seenFallback = new Set<string>();
      const fallbackCodex: string[] = [];
      for (const rawId of [
        ...(bootstrapModels ?? []),
        bootstrapDefaultModel ?? "",
      ]) {
        const id = rawId.trim();
        if (
          !id ||
          seenFallback.has(id) ||
          isUnsupportedCodexModel(id) ||
          !isCodexSeriesModel(id, bootstrapModels)
        ) {
          continue;
        }
        seenFallback.add(id);
        fallbackCodex.push(id);
      }
      if (fallbackCodex.length === 0) {
        return null;
      }
      targetIds = fallbackCodex;
    }
  } else {
    targetIds = Array.from(
      new Set([...extracted.codexModels, ...extracted.thirdPartyModels]),
    );
  }

  if (targetIds.length === 0) {
    return null;
  }

  const trimmedCurrent = currentModel?.trim() ?? "";
  const trimmedBootDefault = bootstrapDefaultModel?.trim() ?? "";
  const defaultModel =
    trimmedCurrent && targetIds.includes(trimmedCurrent)
      ? trimmedCurrent
      : trimmedBootDefault && targetIds.includes(trimmedBootDefault)
        ? trimmedBootDefault
        : targetIds[0];

  return {
    modelIds: targetIds,
    defaultModel,
    codexCount: extracted.codexModels.length,
    thirdPartyCount: extracted.thirdPartyModels.length,
  };
}
