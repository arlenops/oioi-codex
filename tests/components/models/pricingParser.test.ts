import { describe, expect, it } from "vitest";
import type {
  OiOiModelPricingView,
  OiOiPricingModelItem,
} from "@/lib/api/oioiAccount";
import {
  computeVisibleGroups,
  formatPrice,
  formatTokenThreshold,
  modelMatchesGroup,
  parseModelPricing,
  resolveEffectiveGroup,
  sortModels,
} from "@/components/models/pricingParser";

function makeModel(
  overrides: Partial<OiOiPricingModelItem> & { modelName: string },
): OiOiPricingModelItem {
  return {
    description: "",
    icon: "OpenAI",
    vendorId: 2,
    quotaType: 0,
    modelRatio: 1,
    modelPrice: 0,
    completionRatio: 5,
    ownerBy: "",
    enableGroups: ["default"],
    supportedEndpointTypes: ["openai"],
    billingMode: null,
    billingExpr: null,
    tags: [],
    ...overrides,
  };
}

describe("pricingParser", () => {
  it("parses single-tier dynamic token expression (gemini-4-carbon)", () => {
    const model = makeModel({
      modelName: "gemini-4-carbon",
      vendorId: 1,
      modelRatio: 37.5,
      completionRatio: 4,
      billingMode: "tiered_expr",
      billingExpr: 'tier("standard", p * 2 + cr * 0.1 + ai * 2 + c * 10)',
    });

    const parsed = parseModelPricing(model);
    expect(parsed.kind).toBe("token");
    expect(parsed.isDynamic).toBe(true);
    expect(parsed.tiers).toEqual([
      {
        name: "standard",
        inputPer1M: 2,
        outputPer1M: 10,
        cacheReadPer1M: 0.1,
        audioInputPer1M: 2,
      },
    ]);
  });

  it("parses dual-tier context length expression (gpt-6-astra & claude-haiku-5-5)", () => {
    const astra = makeModel({
      modelName: "gpt-6-astra",
      billingMode: "tiered_expr",
      billingExpr:
        'len <= 272000 ? tier("standard", p * 10 + c * 50 + cr * 1 + cc * 12.5 + cc12h * 25) : tier("long_context", p * 20 + c * 75 + cr * 2 + cc * 25 + cc12h * 50)',
    });

    const parsedAstra = parseModelPricing(astra);
    expect(parsedAstra.tiers).toHaveLength(2);
    expect(parsedAstra.tiers[0]).toMatchObject({
      name: "standard",
      conditionKind: "lte",
      thresholdTokens: 272000,
      inputPer1M: 10,
      outputPer1M: 50,
      cacheReadPer1M: 1,
      cacheCreatePer1M: 12.5,
      cacheCreate12hPer1M: 25,
    });
    expect(parsedAstra.tiers[1]).toMatchObject({
      name: "long_context",
      conditionKind: "gt",
      thresholdTokens: 272000,
      inputPer1M: 20,
      outputPer1M: 75,
      cacheReadPer1M: 2,
      cacheCreatePer1M: 25,
      cacheCreate12hPer1M: 50,
    });

    const haiku = makeModel({
      modelName: "claude-haiku-5-5",
      vendorId: 3,
      enableGroups: ["claude code"],
      billingMode: "tiered_expr",
      billingExpr:
        'len <= 100000 ? tier("standard", p * 0.1 + c * 0.5 + cr * 0.01 + cc * 0.125 + cc1h * 0.2) : tier("long_context", p * 0.5 + c * 2.5 + cr * 0.05 + cc * 0.625 + cc1h * 1)',
    });

    const parsedHaiku = parseModelPricing(haiku);
    expect(parsedHaiku.tiers[0]).toMatchObject({
      conditionKind: "lte",
      thresholdTokens: 100000,
      inputPer1M: 0.1,
      outputPer1M: 0.5,
      cacheReadPer1M: 0.01,
      cacheCreatePer1M: 0.125,
      cacheCreate1hPer1M: 0.2,
    });
    expect(parsedHaiku.tiers[1]).toMatchObject({
      conditionKind: "gt",
      thresholdTokens: 100000,
      inputPer1M: 0.5,
      outputPer1M: 2.5,
    });
  });

  it("parses per-call image pricing expressions (gpt-image-2, gemini-3-pro-image-preview, chatgpt-image)", () => {
    const gptImage2 = makeModel({
      modelName: "gpt-image-2",
      quotaType: 1,
      modelRatio: 0,
      modelPrice: 0.15,
      completionRatio: 0,
      billingMode: "tiered_expr",
      billingExpr: `(tier("res_base", fixed(0.15))) * ((
  has(param("size"), "4K") ||
  param("size") == "2880x2880"
) ? 2 : 1)`,
    });
    expect(parseModelPricing(gptImage2)).toMatchObject({
      kind: "perCall",
      isDynamic: true,
      baseCallPrice: 0.15,
      dynamicMultiplierFactor: 2,
      dynamicMultiplierHint: "4k",
    });

    const geminiImage = makeModel({
      modelName: "gemini-3-pro-image-preview",
      quotaType: 1,
      modelRatio: 0,
      modelPrice: 0.3,
      completionRatio: 0,
      billingMode: "tiered_expr",
      billingExpr:
        '(tier("res_base", fixed(0.3))) * (param("generationConfig.imageConfig.imageSize") == "4K" ? 2 : 1)',
    });
    expect(parseModelPricing(geminiImage)).toMatchObject({
      kind: "perCall",
      isDynamic: true,
      baseCallPrice: 0.3,
      dynamicMultiplierFactor: 2,
      dynamicMultiplierHint: "4k",
    });

    const chatgptImage = makeModel({
      modelName: "chatgpt-image",
      quotaType: 1,
      modelRatio: 0,
      modelPrice: 0.1,
      completionRatio: 0,
      billingMode: "tiered_expr",
      billingExpr: 'tier("base", fixed(0.1))',
    });
    expect(parseModelPricing(chatgptImage)).toMatchObject({
      kind: "perCall",
      isDynamic: true,
      baseCallPrice: 0.1,
      dynamicMultiplierFactor: undefined,
      dynamicMultiplierHint: undefined,
    });
  });

  it("parses standard ratio pricing fallback (claude-opus-4-6)", () => {
    const opus = makeModel({
      modelName: "claude-opus-4-6",
      vendorId: 3,
      modelRatio: 2.5,
      completionRatio: 5,
      enableGroups: ["claude code"],
      billingMode: null,
      billingExpr: null,
    });
    expect(parseModelPricing(opus)).toEqual({
      kind: "token",
      isDynamic: false,
      tiers: [{ name: "standard", inputPer1M: 5, outputPer1M: 25 }],
      rawExpr: undefined,
    });
  });

  it("computes effective groups, visible groups, matching, formatting, and sorting", () => {
    const m1 = makeModel({
      modelName: "gpt-6-sol",
      modelRatio: 1,
      enableGroups: ["default", "lite"],
    });
    const m2 = makeModel({
      modelName: "claude-opus-4-6",
      vendorId: 3,
      modelRatio: 2.5,
      enableGroups: ["claude code"],
    });

    const groupRatio = {
      "VIP-T1": 1,
      auto: 1,
      "claude code": 2,
      default: 1,
      lite: 0.5,
    };
    const usableGroup = {
      "VIP-T1": "",
      auto: "自动选择",
      "claude code": "VIP渠道",
      default: "默认渠道",
      lite: "特价渠道",
    };

    expect(
      resolveEffectiveGroup(m1, "all", groupRatio, ["default", "claude code"]),
    ).toEqual({ group: "lite", ratio: 0.5 });
    expect(
      resolveEffectiveGroup(m1, "auto", groupRatio, ["default", "claude code"]),
    ).toEqual({ group: "default", ratio: 1 });
    expect(
      resolveEffectiveGroup(m2, "claude code", groupRatio, [
        "default",
        "claude code",
      ]),
    ).toEqual({ group: "claude code", ratio: 2 });

    expect(modelMatchesGroup(m1, "all", ["default"])).toBe(true);
    expect(modelMatchesGroup(m1, "lite", ["default"])).toBe(true);
    expect(modelMatchesGroup(m2, "default", ["default"])).toBe(false);

    const visible = computeVisibleGroups([m1, m2], groupRatio, usableGroup, [
      "default",
      "claude code",
    ]);
    expect(visible.map((g) => g.id)).toEqual([
      "default",
      "claude code",
      "lite",
    ]);

    expect(formatPrice(2, 1, "1M", "USD", "token")).toBe("$2");
    expect(formatPrice(2, 1, "1K", "USD", "token")).toBe("$0.002");
    expect(formatPrice(0.15, 0.5, "1M", "CNY", "perCall")).toBe("¥0.075");
    expect(formatTokenThreshold(272000)).toBe("272K");

    const pricing: OiOiModelPricingView = {
      siteUrl: "https://api.oioibot.com",
      pricingUrl: "https://api.oioibot.com/pricing",
      fetchedAt: 1700000000,
      quotaPerUnit: 500000,
      usdExchangeRate: 1,
      quotaDisplayType: "CNY",
      currentModel: "gpt-6-sol",
      managedProviderReady: true,
      autoGroups: ["default", "claude code"],
      groupRatio,
      usableGroup,
      vendors: [],
      supportedEndpoint: {},
      recommendedOrder: [],
      requestOrder: ["claude-opus-4-6", "gpt-6-sol"],
      tokenOrder: [],
      models: [m1, m2],
    };

    expect(
      sortModels([m1, m2], "recommended", pricing, "all").map(
        (m) => m.modelName,
      ),
    ).toEqual(["claude-opus-4-6", "gpt-6-sol"]);
    expect(
      sortModels([m2, m1], "priceAsc", pricing, "all").map((m) => m.modelName),
    ).toEqual(["gpt-6-sol", "claude-opus-4-6"]);
  });
});
