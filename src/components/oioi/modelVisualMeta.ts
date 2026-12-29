import { hasIcon } from "@/icons/extracted";
import { peekCachedModelsDev } from "@/components/oioi/modelConfigUtils";
import { codexPresetModelSources } from "@/config/presetModelMetadata";
import type {
  OiOiModelPricingView,
  OiOiPricingModelItem,
} from "@/lib/api/oioiAccount";
import { resolveModelMetadata } from "@/lib/modelMetadata";
import type { CodexCatalogModel } from "@/types";
import { sanitizeUpstreamBrandingText } from "@/utils/errorUtils";

const DEFAULT_METADATA_BASE_URL = "https://api.oioibot.com/v1";

export interface PricingModelLookupEntry {
  item: OiOiPricingModelItem;
  vendorName: string;
}

export interface ModelBrandVisual {
  iconName?: string;
  vendorName: string;
  badgeClass: string;
}

export interface ModelPresentation {
  modelId: string;
  displayName: string;
  iconName?: string;
  vendorName: string;
  badgeClass: string;
  description: string;
  contextLabel: string | null;
  tag: string | null;
  isDefault: boolean;
}

interface BrandStylePreset {
  icon: string;
  vendorName: string;
  badgeClass: string;
}

const OPENAI_STYLE: BrandStylePreset = {
  icon: "openai",
  vendorName: "OpenAI",
  badgeClass:
    "bg-gradient-to-br from-emerald-50 to-teal-50 border border-emerald-200/80 text-[#10a37f] dark:from-emerald-500/15 dark:to-teal-500/15 dark:border-emerald-400/25 dark:text-emerald-300",
};

const OPENAI_REASONING_STYLE: BrandStylePreset = {
  icon: "openai",
  vendorName: "OpenAI",
  badgeClass:
    "bg-gradient-to-br from-violet-50 to-indigo-50 border border-violet-200/80 text-violet-700 dark:from-violet-500/15 dark:to-indigo-500/15 dark:border-violet-400/25 dark:text-violet-300",
};

const CLAUDE_STYLE: BrandStylePreset = {
  icon: "claude",
  vendorName: "Anthropic",
  badgeClass:
    "bg-gradient-to-br from-amber-50 to-orange-50 border border-amber-200/80 text-[#d97757] dark:from-amber-500/15 dark:to-orange-500/15 dark:border-amber-400/25 dark:text-amber-300",
};

const GEMINI_STYLE: BrandStylePreset = {
  icon: "gemini",
  vendorName: "Google",
  badgeClass:
    "bg-gradient-to-br from-sky-50 to-indigo-50 border border-blue-200/80 text-blue-600 dark:from-sky-500/15 dark:to-indigo-500/15 dark:border-sky-400/25 dark:text-sky-300",
};

const GEMMA_STYLE: BrandStylePreset = {
  icon: "gemma",
  vendorName: "Google",
  badgeClass:
    "bg-gradient-to-br from-sky-50 to-blue-50 border border-sky-200/80 text-blue-600 dark:from-sky-500/15 dark:to-blue-500/15 dark:border-sky-400/25 dark:text-sky-300",
};

const DEEPSEEK_STYLE: BrandStylePreset = {
  icon: "deepseek",
  vendorName: "DeepSeek",
  badgeClass:
    "bg-gradient-to-br from-cyan-50 to-blue-50 border border-cyan-200/80 text-[#4d6bfe] dark:from-cyan-500/15 dark:to-blue-500/15 dark:border-cyan-400/25 dark:text-cyan-300",
};

const QWEN_STYLE: BrandStylePreset = {
  icon: "qwen",
  vendorName: "Qwen",
  badgeClass:
    "bg-gradient-to-br from-indigo-50 to-violet-50 border border-indigo-200/80 text-indigo-600 dark:from-indigo-500/15 dark:to-violet-500/15 dark:border-indigo-400/25 dark:text-indigo-300",
};

const ZHIPU_STYLE: BrandStylePreset = {
  icon: "zhipu",
  vendorName: "Zhipu AI",
  badgeClass:
    "bg-gradient-to-br from-blue-50 to-indigo-50 border border-blue-200/80 text-blue-600 dark:from-blue-500/15 dark:to-indigo-500/15 dark:border-blue-400/25 dark:text-blue-300",
};

const KIMI_STYLE: BrandStylePreset = {
  icon: "kimi",
  vendorName: "Moonshot AI",
  badgeClass:
    "bg-gradient-to-br from-slate-100 to-indigo-50 border border-slate-200/90 text-[#111827] dark:from-slate-500/15 dark:to-indigo-500/15 dark:border-slate-400/25 dark:text-white",
};

const MINIMAX_STYLE: BrandStylePreset = {
  icon: "minimax",
  vendorName: "MiniMax",
  badgeClass:
    "bg-gradient-to-br from-rose-50 to-pink-50 border border-rose-200/80 text-rose-600 dark:from-rose-500/15 dark:to-pink-500/15 dark:border-rose-400/25 dark:text-rose-300",
};

const GROK_STYLE: BrandStylePreset = {
  icon: "grok",
  vendorName: "xAI",
  badgeClass:
    "bg-gradient-to-br from-zinc-100 to-slate-100 border border-zinc-200/90 text-[#111827] dark:from-zinc-500/20 dark:to-slate-500/20 dark:border-zinc-400/25 dark:text-white",
};

const DOUBAO_STYLE: BrandStylePreset = {
  icon: "doubao",
  vendorName: "ByteDance",
  badgeClass:
    "bg-gradient-to-br from-sky-50 to-blue-50 border border-sky-200/80 text-sky-600 dark:from-sky-500/15 dark:to-blue-500/15 dark:border-sky-400/25 dark:text-sky-300",
};

const MISTRAL_STYLE: BrandStylePreset = {
  icon: "mistral",
  vendorName: "Mistral",
  badgeClass:
    "bg-gradient-to-br from-amber-50 to-yellow-50 border border-amber-200/80 text-amber-600 dark:from-amber-500/15 dark:to-yellow-500/15 dark:border-amber-400/25 dark:text-amber-300",
};

const META_STYLE: BrandStylePreset = {
  icon: "meta",
  vendorName: "Meta",
  badgeClass:
    "bg-gradient-to-br from-blue-50 to-sky-50 border border-blue-200/80 text-blue-600 dark:from-blue-500/15 dark:to-sky-500/15 dark:border-blue-400/25 dark:text-blue-300",
};

const MIMO_STYLE: BrandStylePreset = {
  icon: "xiaomimimo",
  vendorName: "Xiaomi",
  badgeClass:
    "bg-gradient-to-br from-orange-50 to-amber-50 border border-orange-200/80 text-orange-600 dark:from-orange-500/15 dark:to-amber-500/15 dark:border-orange-400/25 dark:text-orange-300",
};

const HUNYUAN_STYLE: BrandStylePreset = {
  icon: "hunyuan",
  vendorName: "Tencent",
  badgeClass:
    "bg-gradient-to-br from-blue-50 to-cyan-50 border border-blue-200/80 text-blue-600 dark:from-blue-500/15 dark:to-cyan-500/15 dark:border-blue-400/25 dark:text-blue-300",
};

const WENXIN_STYLE: BrandStylePreset = {
  icon: "wenxin",
  vendorName: "Baidu",
  badgeClass:
    "bg-gradient-to-br from-blue-50 to-indigo-50 border border-blue-200/80 text-blue-600 dark:from-blue-500/15 dark:to-indigo-500/15 dark:border-blue-400/25 dark:text-blue-300",
};

const STEPFUN_STYLE: BrandStylePreset = {
  icon: "stepfun",
  vendorName: "StepFun",
  badgeClass:
    "bg-gradient-to-br from-teal-50 to-cyan-50 border border-teal-200/80 text-teal-600 dark:from-teal-500/15 dark:to-cyan-500/15 dark:border-teal-400/25 dark:text-teal-300",
};

const YI_STYLE: BrandStylePreset = {
  icon: "yi",
  vendorName: "01.AI",
  badgeClass:
    "bg-gradient-to-br from-emerald-50 to-cyan-50 border border-emerald-200/80 text-emerald-700 dark:from-emerald-500/15 dark:to-cyan-500/15 dark:border-emerald-400/25 dark:text-emerald-300",
};

const PERPLEXITY_STYLE: BrandStylePreset = {
  icon: "perplexity",
  vendorName: "Perplexity",
  badgeClass:
    "bg-gradient-to-br from-teal-50 to-sky-50 border border-teal-200/80 text-teal-700 dark:from-teal-500/15 dark:to-sky-500/15 dark:border-teal-400/25 dark:text-teal-300",
};

const COHERE_STYLE: BrandStylePreset = {
  icon: "cohere",
  vendorName: "Cohere",
  badgeClass:
    "bg-gradient-to-br from-emerald-50 to-lime-50 border border-emerald-200/80 text-emerald-700 dark:from-emerald-500/15 dark:to-lime-500/15 dark:border-emerald-400/25 dark:text-emerald-300",
};

const MIDJOURNEY_STYLE: BrandStylePreset = {
  icon: "midjourney",
  vendorName: "Midjourney",
  badgeClass:
    "bg-gradient-to-br from-slate-100 to-zinc-100 border border-slate-200/90 text-[#111827] dark:from-slate-500/15 dark:to-zinc-500/15 dark:border-slate-400/25 dark:text-white",
};

const STABILITY_STYLE: BrandStylePreset = {
  icon: "stability",
  vendorName: "Stability AI",
  badgeClass:
    "bg-gradient-to-br from-purple-50 to-fuchsia-50 border border-purple-200/80 text-purple-600 dark:from-purple-500/15 dark:to-fuchsia-500/15 dark:border-purple-400/25 dark:text-purple-300",
};

const NVIDIA_STYLE: BrandStylePreset = {
  icon: "nvidia",
  vendorName: "NVIDIA",
  badgeClass:
    "bg-gradient-to-br from-lime-50 to-emerald-50 border border-lime-200/80 text-lime-700 dark:from-lime-500/15 dark:to-emerald-500/15 dark:border-lime-400/25 dark:text-lime-300",
};

const GOOGLE_STYLE: BrandStylePreset = {
  icon: "google",
  vendorName: "Google",
  badgeClass:
    "bg-gradient-to-br from-sky-50 to-blue-50 border border-blue-200/80 text-blue-600 dark:from-sky-500/15 dark:to-blue-500/15 dark:border-sky-400/25 dark:text-sky-300",
};

const FALLBACK_BADGE_CLASS =
  "bg-gradient-to-br from-slate-100 to-zinc-100 border border-black/[0.08] text-[#374151] dark:from-white/[0.08] dark:to-white/[0.04] dark:border-white/[0.12] dark:text-gray-200";

const ICON_ALIAS_TO_PRESET: Record<string, BrandStylePreset> = {
  openai: OPENAI_STYLE,
  chatgpt: OPENAI_STYLE,
  codex: OPENAI_STYLE,
  claude: CLAUDE_STYLE,
  anthropic: CLAUDE_STYLE,
  gemini: GEMINI_STYLE,
  gemma: GEMMA_STYLE,
  google: GOOGLE_STYLE,
  deepseek: DEEPSEEK_STYLE,
  qwen: QWEN_STYLE,
  qwq: QWEN_STYLE,
  alibaba: QWEN_STYLE,
  bailian: QWEN_STYLE,
  dashscope: QWEN_STYLE,
  qianwen: QWEN_STYLE,
  zhipu: ZHIPU_STYLE,
  chatglm: ZHIPU_STYLE,
  glm: ZHIPU_STYLE,
  kimi: KIMI_STYLE,
  moonshot: KIMI_STYLE,
  minimax: MINIMAX_STYLE,
  grok: GROK_STYLE,
  xai: GROK_STYLE,
  "x-ai": GROK_STYLE,
  doubao: DOUBAO_STYLE,
  bytedance: DOUBAO_STYLE,
  mistral: MISTRAL_STYLE,
  meta: META_STYLE,
  llama: META_STYLE,
  xiaomi: MIMO_STYLE,
  xiaomimimo: MIMO_STYLE,
  mimo: MIMO_STYLE,
  hunyuan: HUNYUAN_STYLE,
  tencent: HUNYUAN_STYLE,
  wenxin: WENXIN_STYLE,
  ernie: WENXIN_STYLE,
  baidu: WENXIN_STYLE,
  stepfun: STEPFUN_STYLE,
  yi: YI_STYLE,
  perplexity: PERPLEXITY_STYLE,
  cohere: COHERE_STYLE,
  midjourney: MIDJOURNEY_STYLE,
  stability: STABILITY_STYLE,
  nvidia: NVIDIA_STYLE,
};

function stripVendorPrefix(modelId: string): string {
  const trimmed = modelId.trim().toLowerCase();
  const slash = trimmed.lastIndexOf("/");
  return slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
}

function normalizeIconKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\.color$/i, "")
    .replace(/-color$/i, "")
    .replace(/\.svg$/i, "")
    .replace(/[^a-z0-9-]/g, "");
}

function pickValidatedIcon(iconName: string): string | undefined {
  return hasIcon(iconName) ? iconName : undefined;
}

function matchPresetByToken(raw?: string | null): BrandStylePreset | null {
  if (!raw?.trim()) return null;
  const cleaned = normalizeIconKey(raw);
  if (cleaned && ICON_ALIAS_TO_PRESET[cleaned]) {
    return ICON_ALIAS_TO_PRESET[cleaned];
  }
  const lower = raw.trim().toLowerCase();
  for (const [alias, preset] of Object.entries(ICON_ALIAS_TO_PRESET)) {
    if (alias.length >= 3 && lower.includes(alias)) {
      return preset;
    }
  }
  if (cleaned && hasIcon(cleaned)) {
    return {
      icon: cleaned,
      vendorName: raw.trim(),
      badgeClass: FALLBACK_BADGE_CLASS,
    };
  }
  return null;
}

function matchPresetByModelId(modelId: string): BrandStylePreset | null {
  const lower = modelId.trim().toLowerCase();
  const base = stripVendorPrefix(lower);

  if (base.startsWith("claude") || lower.startsWith("anthropic/")) {
    return CLAUDE_STYLE;
  }
  if (
    base.startsWith("gemini") ||
    base.includes("banana") ||
    base.startsWith("imagen") ||
    base.startsWith("veo")
  ) {
    return GEMINI_STYLE;
  }
  if (base.startsWith("gemma")) {
    return GEMMA_STYLE;
  }
  if (/^o[134](?:$|-)/.test(base)) {
    return OPENAI_REASONING_STYLE;
  }
  if (
    base.startsWith("gpt") ||
    base.startsWith("codex") ||
    base.includes("codex") ||
    base.startsWith("chatgpt") ||
    base.startsWith("dall-e") ||
    base.startsWith("sora") ||
    lower.startsWith("openai/")
  ) {
    return OPENAI_STYLE;
  }
  if (base.startsWith("deepseek")) return DEEPSEEK_STYLE;
  if (base.startsWith("qwen") || base.startsWith("qwq")) return QWEN_STYLE;
  if (base.startsWith("glm") || base.startsWith("chatglm")) return ZHIPU_STYLE;
  if (base.startsWith("kimi") || base.startsWith("moonshot")) return KIMI_STYLE;
  if (base.startsWith("minimax") || base.startsWith("abab")) {
    return MINIMAX_STYLE;
  }
  if (base.startsWith("grok")) return GROK_STYLE;
  if (base.startsWith("doubao") || base.startsWith("seed")) return DOUBAO_STYLE;
  if (
    base.startsWith("mistral") ||
    base.startsWith("mixtral") ||
    base.startsWith("codestral") ||
    base.startsWith("devstral")
  ) {
    return MISTRAL_STYLE;
  }
  if (base.startsWith("llama") || lower.startsWith("meta/")) return META_STYLE;
  if (base.startsWith("mimo") || lower.startsWith("xiaomi/")) return MIMO_STYLE;
  if (base.startsWith("hunyuan")) return HUNYUAN_STYLE;
  if (base.startsWith("ernie") || base.startsWith("wenxin")) {
    return WENXIN_STYLE;
  }
  if (base.startsWith("step")) return STEPFUN_STYLE;
  if (base === "yi" || base.startsWith("yi-")) return YI_STYLE;
  if (base.startsWith("sonar")) return PERPLEXITY_STYLE;
  if (base.startsWith("command")) return COHERE_STYLE;
  if (base.startsWith("midjourney") || /^mj(?:$|-)/.test(base)) {
    return MIDJOURNEY_STYLE;
  }
  if (base.startsWith("sdxl") || base.startsWith("stable-diffusion")) {
    return STABILITY_STYLE;
  }
  if (base.startsWith("nemotron")) return NVIDIA_STYLE;

  return null;
}

export function buildPricingModelLookup(
  pricing: OiOiModelPricingView | null | undefined,
): Map<string, PricingModelLookupEntry> {
  const map = new Map<string, PricingModelLookupEntry>();
  if (!pricing) return map;

  const vendorNames = new Map<number, string>();
  for (const vendor of pricing.vendors ?? []) {
    vendorNames.set(vendor.id, vendor.name);
  }

  for (const item of pricing.models ?? []) {
    const key = item.modelName?.trim().toLowerCase();
    if (!key) continue;
    const vendorName =
      item.vendorId != null ? (vendorNames.get(item.vendorId) ?? "") : "";
    map.set(key, { item, vendorName });
  }
  return map;
}

export function formatContextWindowShort(
  raw?: string | number | null,
): string | null {
  if (raw === undefined || raw === null) return null;
  const parsed =
    typeof raw === "number" ? raw : Number.parseInt(String(raw).trim(), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  if (parsed >= 950_000) {
    const millions = parsed / 1_000_000;
    const rounded = Math.round(millions * 10) / 10;
    return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}M`;
  }
  if (parsed >= 1_000) {
    if (parsed === 131_072) return "128K";
    if (parsed === 262_144) return "256K";
    if (parsed === 524_288) return "512K";
    return `${Math.round(parsed / 1_000)}K`;
  }
  return String(Math.round(parsed));
}

export function resolveModelBrandIcon(
  modelId: string,
  options?: {
    pricingIcon?: string | null;
    vendorName?: string | null;
    ownerBy?: string | null;
  },
): ModelBrandVisual {
  const matched =
    matchPresetByModelId(modelId) ??
    matchPresetByToken(options?.pricingIcon) ??
    matchPresetByToken(options?.vendorName) ??
    matchPresetByToken(options?.ownerBy);

  if (matched) {
    const validated = pickValidatedIcon(matched.icon);
    const resolvedVendor =
      sanitizeUpstreamBrandingText(options?.vendorName?.trim() || "") ||
      matched.vendorName;
    return {
      iconName: validated,
      vendorName: resolvedVendor,
      badgeClass: matched.badgeClass,
    };
  }

  const fallbackVendor =
    sanitizeUpstreamBrandingText(options?.vendorName?.trim() || "") ||
    sanitizeUpstreamBrandingText(options?.ownerBy?.trim() || "") ||
    modelId.trim() ||
    "AI";

  return {
    iconName: undefined,
    vendorName: fallbackVendor,
    badgeClass: FALLBACK_BADGE_CLASS,
  };
}

function buildFallbackDescription(
  modelId: string,
  vendorName: string,
  isZh: boolean,
): string {
  const base = stripVendorPrefix(modelId);
  if (!base) return vendorName;

  if (base.startsWith("claude")) {
    if (base.includes("opus")) {
      return isZh
        ? "Anthropic 旗舰推理与复杂工程模型"
        : "Anthropic flagship reasoning and engineering model";
    }
    if (base.includes("haiku")) {
      return isZh
        ? "Anthropic 轻量快速响应模型"
        : "Anthropic fast and lightweight model";
    }
    return isZh
      ? "Anthropic 均衡编程与多轮对话模型"
      : "Anthropic balanced coding and chat model";
  }

  if (base.startsWith("gemini")) {
    if (base.includes("flash")) {
      return isZh
        ? "Google 高速多模态与长上下文模型"
        : "Google fast multimodal long-context model";
    }
    return isZh
      ? "Google 旗舰多模态与深度推理模型"
      : "Google flagship multimodal reasoning model";
  }

  if (/^o[134](?:$|-)/.test(base)) {
    return isZh
      ? "OpenAI o 系列深度推理与架构分析模型"
      : "OpenAI o-series deep reasoning model";
  }

  if (
    base.startsWith("gpt") ||
    base.includes("codex") ||
    base.startsWith("chatgpt")
  ) {
    if (base.includes("mini") || base.includes("nano")) {
      return isZh
        ? "OpenAI 轻量低延迟编程与问答模型"
        : "OpenAI fast lightweight coding model";
    }
    if (base.includes("image")) {
      return isZh
        ? "OpenAI 原生图像生成与编辑模型"
        : "OpenAI native image generation model";
    }
    if (base.includes("codex")) {
      return isZh
        ? "OpenAI Codex 专项代码生成与重构模型"
        : "OpenAI Codex specialized coding model";
    }
    return isZh
      ? "OpenAI 通用编程与复杂任务主力模型"
      : "OpenAI flagship coding and reasoning model";
  }

  if (base.startsWith("deepseek")) {
    if (base.includes("r1") || base.includes("reason")) {
      return isZh
        ? "DeepSeek 深度思考推理模型"
        : "DeepSeek deep reasoning model";
    }
    return isZh
      ? "DeepSeek 高性价比通用编程模型"
      : "DeepSeek cost-efficient coding model";
  }

  if (base.startsWith("qwen") || base.startsWith("qwq")) {
    return base.includes("coder")
      ? isZh
        ? "通义千问专项代码模型"
        : "Qwen specialized coding model"
      : isZh
        ? "通义千问通用对话与推理模型"
        : "Qwen general-purpose reasoning model";
  }

  if (base.startsWith("glm") || base.startsWith("chatglm")) {
    return isZh
      ? "智谱 GLM 通用与编程模型"
      : "Zhipu GLM general and coding model";
  }

  if (base.startsWith("kimi") || base.startsWith("moonshot")) {
    return isZh
      ? "月之暗面 Kimi 长上下文模型"
      : "Moonshot Kimi long-context model";
  }

  if (base.startsWith("grok")) {
    return isZh
      ? "xAI Grok 推理与实时对话模型"
      : "xAI Grok reasoning and chat model";
  }

  if (base.startsWith("minimax") || base.startsWith("abab")) {
    return isZh
      ? "MiniMax 多模态与长文本模型"
      : "MiniMax multimodal long-context model";
  }

  if (base.startsWith("doubao") || base.startsWith("seed")) {
    return isZh ? "字节跳动豆包通用模型" : "ByteDance Doubao general model";
  }

  if (
    base.startsWith("mistral") ||
    base.startsWith("mixtral") ||
    base.startsWith("codestral") ||
    base.startsWith("devstral")
  ) {
    return isZh
      ? "Mistral 高效编程与对话模型"
      : "Mistral efficient coding and chat model";
  }

  if (base.startsWith("llama")) {
    return isZh
      ? "Meta Llama 开源系列语言模型"
      : "Meta Llama open-weight language model";
  }

  if (base.startsWith("mimo")) {
    return isZh ? "小米 MiMo 推理与代码模型" : "Xiaomi MiMo reasoning model";
  }

  return vendorName;
}

export function resolveModelPresentation(params: {
  modelId: string;
  catalogEntry?: CodexCatalogModel;
  pricingEntry?: PricingModelLookupEntry;
  lang?: string;
  isDefault?: boolean;
  baseUrl?: string;
}): ModelPresentation {
  const {
    modelId,
    catalogEntry,
    pricingEntry,
    lang = "zh",
    isDefault = false,
    baseUrl,
  } = params;
  const isZh = !lang.toLowerCase().startsWith("en");
  const trimmedId = modelId.trim();
  const visual = resolveModelBrandIcon(trimmedId, {
    pricingIcon: pricingEntry?.item.icon,
    vendorName: pricingEntry?.vendorName,
    ownerBy: pricingEntry?.item.ownerBy,
  });

  const serverDescription = sanitizeUpstreamBrandingText(
    pricingEntry?.item.description?.trim() || "",
  );
  const description =
    serverDescription ||
    buildFallbackDescription(trimmedId, visual.vendorName, isZh);

  const metaContext = resolveModelMetadata(trimmedId, {
    baseUrl: baseUrl?.trim() || DEFAULT_METADATA_BASE_URL,
    presets: codexPresetModelSources(),
    modelsDev: peekCachedModelsDev(),
  })?.contextWindow;

  const contextLabel =
    formatContextWindowShort(catalogEntry?.contextWindow) ??
    formatContextWindowShort(metaContext);

  const serverTag = sanitizeUpstreamBrandingText(
    pricingEntry?.item.tags?.find((item) => item?.trim())?.trim() || "",
  );

  return {
    modelId: trimmedId,
    displayName: catalogEntry?.displayName?.trim() || trimmedId,
    iconName: visual.iconName,
    vendorName: visual.vendorName,
    badgeClass: visual.badgeClass,
    description,
    contextLabel,
    tag: serverTag || null,
    isDefault,
  };
}
