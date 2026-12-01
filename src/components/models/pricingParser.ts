import type {
  OiOiModelPricingView,
  OiOiPricingModelItem,
} from "@/lib/api/oioiAccount";

export type PricingUnit = "1M" | "1K";
export type CurrencyDisplay = "USD" | "CNY";
export type ModelSortOption =
  | "recommended"
  | "priceAsc"
  | "priceDesc"
  | "nameAsc";
export type BillingFilter = "all" | "token" | "perCall";

export interface TokenTierRates {
  name: string;
  conditionKind?: "lte" | "gt";
  thresholdTokens?: number;
  inputPer1M?: number;
  outputPer1M?: number;
  cacheReadPer1M?: number;
  cacheCreatePer1M?: number;
  cacheCreate1hPer1M?: number;
  cacheCreate12hPer1M?: number;
  audioInputPer1M?: number;
  audioOutputPer1M?: number;
}

export interface ParsedModelPricing {
  kind: "token" | "perCall";
  isDynamic: boolean;
  tiers: TokenTierRates[];
  baseCallPrice?: number;
  dynamicMultiplierFactor?: number;
  dynamicMultiplierHint?: "4k" | "dynamic";
  rawExpr?: string;
}

export interface EffectiveGroupInfo {
  group: string | null;
  ratio: number;
}

export interface VisibleGroupOption {
  id: string;
  ratio: number;
  description: string;
  modelCount: number;
}

interface TierCall {
  name: string;
  body: string;
}

const RATE_VAR_TO_FIELD: Record<string, keyof TokenTierRates> = {
  p: "inputPer1M",
  c: "outputPer1M",
  cr: "cacheReadPer1M",
  cc: "cacheCreatePer1M",
  cc1h: "cacheCreate1hPer1M",
  cc12h: "cacheCreate12hPer1M",
  ai: "audioInputPer1M",
  ao: "audioOutputPer1M",
};

/**
 * Scan every `tier("name", <inner>)` invocation using balanced-parenthesis
 * matching so nested helper calls (e.g. `fixed(0.15)`) do not truncate early.
 */
export function extractTierCalls(expr: string): TierCall[] {
  const results: TierCall[] = [];
  const pattern = /\btier\s*\(/g;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(expr)) !== null) {
    const openIdx = expr.indexOf("(", match.index);
    if (openIdx === -1) break;

    let depth = 1;
    let i = openIdx + 1;
    let quote: string | null = null;

    while (i < expr.length && depth > 0) {
      const ch = expr[i];
      if (quote) {
        if (ch === "\\" && i + 1 < expr.length) {
          i += 2;
          continue;
        }
        if (ch === quote) {
          quote = null;
        }
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === "(") {
        depth += 1;
      } else if (ch === ")") {
        depth -= 1;
      }
      i += 1;
    }

    if (depth !== 0) continue;

    const inner = expr.slice(openIdx + 1, i - 1).trim();
    const argMatch = inner.match(/^(['"])([^'"]*)\1\s*,\s*([\s\S]+)$/);
    if (!argMatch) continue;

    results.push({
      name: argMatch[2] || "standard",
      body: argMatch[3].trim(),
    });
  }

  return results;
}

function parseTierBodyRates(name: string, body: string): TokenTierRates {
  const tier: TokenTierRates = { name };
  const rateRegex = /\b(p|c|cr|cc|cc1h|cc12h|ai|ao)\s*\*\s*(\d+(?:\.\d+)?)/g;
  let match: RegExpExecArray | null;

  while ((match = rateRegex.exec(body)) !== null) {
    const field = RATE_VAR_TO_FIELD[match[1]];
    const value = Number(match[2]);
    if (field && Number.isFinite(value)) {
      (tier as unknown as Record<string, number>)[field] = value;
    }
  }

  return tier;
}

function hasAnyNumericRate(tier: TokenTierRates): boolean {
  return (
    tier.inputPer1M !== undefined ||
    tier.outputPer1M !== undefined ||
    tier.cacheReadPer1M !== undefined ||
    tier.cacheCreatePer1M !== undefined ||
    tier.cacheCreate1hPer1M !== undefined ||
    tier.cacheCreate12hPer1M !== undefined ||
    tier.audioInputPer1M !== undefined ||
    tier.audioOutputPer1M !== undefined
  );
}

/**
 * Parse a New API model pricing item (either standard ratio or `tiered_expr`)
 * into structured rates ready for group-ratio scaling and unit formatting.
 */
export function parseModelPricing(
  model: OiOiPricingModelItem,
): ParsedModelPricing {
  const expr = model.billingExpr?.trim() ?? "";
  const isDynamic = model.billingMode === "tiered_expr" && expr.length > 0;

  if (model.quotaType === 1) {
    let baseCallPrice = Number.isFinite(model.modelPrice)
      ? Math.max(0, model.modelPrice)
      : 0;
    let dynamicMultiplierFactor: number | undefined;
    let dynamicMultiplierHint: "4k" | "dynamic" | undefined;

    if (isDynamic) {
      const fixedMatch = expr.match(/\bfixed\(\s*(\d+(?:\.\d+)?)\s*\)/);
      if (fixedMatch) {
        const parsedFixed = Number(fixedMatch[1]);
        if (Number.isFinite(parsedFixed)) {
          baseCallPrice = parsedFixed;
        }
      }

      const factorMatch = expr.match(/\?\s*(\d+(?:\.\d+)?)\s*:\s*1(?:\.0+)?\b/);
      if (factorMatch) {
        const factor = Number(factorMatch[1]);
        if (Number.isFinite(factor) && factor !== 1) {
          dynamicMultiplierFactor = factor;
          dynamicMultiplierHint = /(?:4k|4K|imageSize|3840|4096)/.test(expr)
            ? "4k"
            : "dynamic";
        }
      }
    }

    return {
      kind: "perCall",
      isDynamic,
      tiers: [],
      baseCallPrice,
      dynamicMultiplierFactor,
      dynamicMultiplierHint,
      rawExpr: expr || undefined,
    };
  }

  if (isDynamic) {
    const tierCalls = extractTierCalls(expr);
    if (tierCalls.length > 0) {
      const lenMatch = expr.match(/\blen\s*<=\s*(\d+)/);
      const thresholdTokens = lenMatch ? Number(lenMatch[1]) : undefined;
      const validThreshold =
        thresholdTokens !== undefined && Number.isFinite(thresholdTokens)
          ? thresholdTokens
          : undefined;

      const parsedTiers = tierCalls
        .map((call, idx) => {
          const parsed = parseTierBodyRates(call.name, call.body);
          if (tierCalls.length === 2 && validThreshold !== undefined) {
            parsed.conditionKind = idx === 0 ? "lte" : "gt";
            parsed.thresholdTokens = validThreshold;
          }
          return parsed;
        })
        .filter(hasAnyNumericRate);

      if (parsedTiers.length > 0) {
        return {
          kind: "token",
          isDynamic: true,
          tiers: parsedTiers,
          rawExpr: expr,
        };
      }
    }
  }

  const baseInput = Math.max(
    0,
    Number.isFinite(model.modelRatio) ? model.modelRatio * 2 : 0,
  );
  const compRatio =
    Number.isFinite(model.completionRatio) && model.completionRatio > 0
      ? model.completionRatio
      : 1;

  return {
    kind: "token",
    isDynamic,
    tiers: [
      {
        name: "standard",
        inputPer1M: baseInput,
        outputPer1M: baseInput * compRatio,
      },
    ],
    rawExpr: expr || undefined,
  };
}

/**
 * Determine which group and multiplier ratio applies to a model for display.
 */
export function resolveEffectiveGroup(
  model: OiOiPricingModelItem,
  selectedGroup: string,
  groupRatio: Record<string, number>,
  autoGroups: string[],
): EffectiveGroupInfo {
  const ratioOf = (group: string): number => {
    const candidate = groupRatio[group];
    return typeof candidate === "number" && Number.isFinite(candidate)
      ? candidate
      : 1;
  };

  if (selectedGroup !== "all" && selectedGroup !== "auto") {
    return {
      group: selectedGroup,
      ratio: ratioOf(selectedGroup),
    };
  }

  if (selectedGroup === "auto") {
    const matchedAuto =
      autoGroups.find((g) => model.enableGroups.includes(g)) ??
      model.enableGroups[0] ??
      null;
    return {
      group: matchedAuto,
      ratio: matchedAuto ? ratioOf(matchedAuto) : 1,
    };
  }

  if (model.enableGroups.length === 0) {
    return { group: null, ratio: 1 };
  }

  let bestGroup = model.enableGroups[0];
  let bestRatio = ratioOf(bestGroup);
  const autoIndex = (group: string) => {
    const idx = autoGroups.indexOf(group);
    return idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
  };

  for (const candidate of model.enableGroups.slice(1)) {
    const candidateRatio = ratioOf(candidate);
    if (
      candidateRatio < bestRatio ||
      (candidateRatio === bestRatio &&
        autoIndex(candidate) < autoIndex(bestGroup))
    ) {
      bestGroup = candidate;
      bestRatio = candidateRatio;
    }
  }

  return { group: bestGroup, ratio: bestRatio };
}

export function modelMatchesGroup(
  model: OiOiPricingModelItem,
  selectedGroup: string,
  autoGroups: string[],
): boolean {
  if (selectedGroup === "all") return true;
  if (selectedGroup === "auto") {
    return (
      autoGroups.length === 0 ||
      model.enableGroups.some((g) => autoGroups.includes(g))
    );
  }
  return model.enableGroups.includes(selectedGroup);
}

/**
 * Build an ordered list of meaningful groups, hiding empty placeholder tiers
 * such as unconfigured VIP-T1..T5 entries.
 */
export function computeVisibleGroups(
  models: OiOiPricingModelItem[],
  groupRatio: Record<string, number>,
  usableGroup: Record<string, string>,
  autoGroups: string[],
): VisibleGroupOption[] {
  const counts = new Map<string, number>();
  const allCandidates = new Set<string>([
    ...Object.keys(usableGroup),
    ...Object.keys(groupRatio),
    ...autoGroups,
  ]);

  for (const model of models) {
    for (const group of model.enableGroups) {
      allCandidates.add(group);
      counts.set(group, (counts.get(group) ?? 0) + 1);
    }
  }

  const visible: VisibleGroupOption[] = [];
  for (const id of allCandidates) {
    if (!id || id === "auto") continue;
    const modelCount = counts.get(id) ?? 0;
    const description = (usableGroup[id] ?? "").trim();
    if (modelCount === 0 && !description) continue;

    const rawRatio = groupRatio[id];
    const ratio =
      typeof rawRatio === "number" && Number.isFinite(rawRatio) ? rawRatio : 1;

    visible.push({
      id,
      ratio,
      description,
      modelCount,
    });
  }

  visible.sort((a, b) => {
    if (a.id === "default" && b.id !== "default") return -1;
    if (b.id === "default" && a.id !== "default") return 1;
    const aAuto = autoGroups.indexOf(a.id);
    const bAuto = autoGroups.indexOf(b.id);
    if (aAuto !== -1 || bAuto !== -1) {
      if (aAuto === -1) return 1;
      if (bAuto === -1) return -1;
      if (aAuto !== bAuto) return aAuto - bAuto;
    }
    return a.id.localeCompare(b.id);
  });

  return visible;
}

export function formatRatioMultiplier(ratio: number): string {
  const clean = Number(ratio.toPrecision(6));
  return `×${clean}`;
}

export function formatPrice(
  baseAmount: number | undefined,
  ratio: number,
  unit: PricingUnit,
  currency: CurrencyDisplay,
  kind: "token" | "perCall",
): string {
  if (baseAmount === undefined || !Number.isFinite(baseAmount)) return "-";
  const symbol = currency === "CNY" ? "¥" : "$";
  let effective = Math.max(0, baseAmount * ratio);
  if (kind === "token" && unit === "1K") {
    effective /= 1000;
  }

  const normalized = Number(effective.toPrecision(8));
  if (normalized === 0) return `${symbol}0`;

  const raw = normalized >= 1 ? normalized.toFixed(4) : normalized.toFixed(8);
  const compact = raw.replace(/\.?0+$/, "");
  return `${symbol}${compact}`;
}

export function formatTokenThreshold(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0";
  if (tokens >= 1000) {
    const k = tokens / 1000;
    return Number.isInteger(k) ? `${k}K` : `${Number(k.toFixed(1))}K`;
  }
  return String(tokens);
}

function primarySortPrice(
  model: OiOiPricingModelItem,
  parsed: ParsedModelPricing,
  selectedGroup: string,
  pricing: OiOiModelPricingView,
): number {
  const { ratio } = resolveEffectiveGroup(
    model,
    selectedGroup,
    pricing.groupRatio,
    pricing.autoGroups,
  );
  if (parsed.kind === "perCall") {
    const base = parsed.baseCallPrice ?? model.modelPrice;
    return Number.isFinite(base) ? base * ratio : Number.MAX_SAFE_INTEGER;
  }
  const base =
    parsed.tiers[0]?.inputPer1M ??
    (Number.isFinite(model.modelRatio) ? model.modelRatio * 2 : 0);
  return Number.isFinite(base) ? base * ratio : Number.MAX_SAFE_INTEGER;
}

export function sortModels(
  models: OiOiPricingModelItem[],
  sortBy: ModelSortOption,
  pricing: OiOiModelPricingView,
  selectedGroup: string,
): OiOiPricingModelItem[] {
  const recommendedRank = new Map<string, number>();
  for (const list of [
    pricing.recommendedOrder,
    pricing.requestOrder,
    pricing.tokenOrder,
  ]) {
    for (const name of list) {
      if (!recommendedRank.has(name)) {
        recommendedRank.set(name, recommendedRank.size);
      }
    }
  }

  const parsedCache = new Map<string, ParsedModelPricing>();
  const getParsed = (model: OiOiPricingModelItem) => {
    let entry = parsedCache.get(model.modelName);
    if (!entry) {
      entry = parseModelPricing(model);
      parsedCache.set(model.modelName, entry);
    }
    return entry;
  };

  return models
    .map((model, originalIndex) => ({ model, originalIndex }))
    .sort((a, b) => {
      switch (sortBy) {
        case "nameAsc":
          return a.model.modelName.localeCompare(b.model.modelName);
        case "priceAsc": {
          const diff =
            primarySortPrice(
              a.model,
              getParsed(a.model),
              selectedGroup,
              pricing,
            ) -
            primarySortPrice(
              b.model,
              getParsed(b.model),
              selectedGroup,
              pricing,
            );
          return diff !== 0
            ? diff
            : a.model.modelName.localeCompare(b.model.modelName);
        }
        case "priceDesc": {
          const diff =
            primarySortPrice(
              b.model,
              getParsed(b.model),
              selectedGroup,
              pricing,
            ) -
            primarySortPrice(
              a.model,
              getParsed(a.model),
              selectedGroup,
              pricing,
            );
          return diff !== 0
            ? diff
            : a.model.modelName.localeCompare(b.model.modelName);
        }
        case "recommended":
        default: {
          const rankA =
            recommendedRank.get(a.model.modelName) ?? Number.MAX_SAFE_INTEGER;
          const rankB =
            recommendedRank.get(b.model.modelName) ?? Number.MAX_SAFE_INTEGER;
          if (rankA !== rankB) return rankA - rankB;
          return a.originalIndex - b.originalIndex;
        }
      }
    })
    .map((entry) => entry.model);
}
