import { fillCodexCatalogModel } from "@/components/providers/forms/modelMetadataFill";
import { codexPresetModelSources } from "@/config/presetModelMetadata";
import { isGptModelId, resolveModelMetadata } from "@/lib/modelMetadata";
import { fetchModelsDev, type ModelsDevResponse } from "@/lib/modelsDev";
import type { CodexCatalogModel } from "@/types";

export const CODEX_REASONING_LEVELS = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
] as const;

const MODELS_DEV_TTL_MS = 60 * 60 * 1000;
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

export function buildCatalogEntriesForSave({
  selectedIds,
  defaultModel,
  existingEntries,
  baseUrl,
  modelsDev,
}: {
  selectedIds: readonly string[];
  defaultModel: string;
  existingEntries?: readonly CodexCatalogModel[];
  baseUrl?: string;
  modelsDev?: ModelsDevResponse;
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
    if (!metadata) {
      return baseRow;
    }
    return fillCodexCatalogModel(baseRow, metadata, CODEX_REASONING_LEVELS);
  });
}

let modelsDevCache: { data: ModelsDevResponse; fetchedAt: number } | null =
  null;
let modelsDevPending: Promise<ModelsDevResponse | undefined> | null = null;

export async function getCachedModelsDev(): Promise<
  ModelsDevResponse | undefined
> {
  if (
    modelsDevCache &&
    Date.now() - modelsDevCache.fetchedAt < MODELS_DEV_TTL_MS
  ) {
    return modelsDevCache.data;
  }
  if (modelsDevPending) {
    return modelsDevPending;
  }
  modelsDevPending = fetchModelsDev()
    .then((data) => {
      modelsDevCache = { data, fetchedAt: Date.now() };
      return data;
    })
    .catch(() => undefined)
    .finally(() => {
      modelsDevPending = null;
    });
  return modelsDevPending;
}
