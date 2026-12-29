import { describe, expect, it } from "vitest";
import { hasIcon } from "@/icons/extracted";
import {
  buildPricingModelLookup,
  formatContextWindowShort,
  resolveModelBrandIcon,
  resolveModelPresentation,
} from "@/components/oioi/modelVisualMeta";
import type { OiOiModelPricingView } from "@/lib/api/oioiAccount";

describe("modelVisualMeta", () => {
  it("maps major model families to real extracted brand SVG icons", () => {
    const cases: Array<[string, string]> = [
      ["gpt-6-sol", "openai"],
      ["gpt-5.3-codex", "openai"],
      ["o3-pro", "openai"],
      ["claude-opus-4.6", "claude"],
      ["gemini-2.5-pro", "gemini"],
      ["deepseek-r1", "deepseek"],
      ["qwen3-coder", "qwen"],
      ["glm-4.7", "zhipu"],
      ["kimi-k2", "kimi"],
      ["grok-4", "grok"],
      ["minimax-m1", "minimax"],
      ["doubao-seed", "doubao"],
      ["mistral-large", "mistral"],
      ["llama-4", "meta"],
    ];

    for (const [modelId, expectedIcon] of cases) {
      const visual = resolveModelBrandIcon(modelId);
      expect(visual.iconName, `icon for ${modelId}`).toBe(expectedIcon);
      expect(hasIcon(expectedIcon), `hasIcon(${expectedIcon})`).toBe(true);
    }
  });

  it("prefers sanitized server description over fallback copy", () => {
    const pricing: OiOiModelPricingView = {
      siteUrl: "https://oioiart.com",
      pricingUrl: "https://oioiart.com/pricing",
      fetchedAt: 1700000000,
      quotaPerUnit: 500000,
      usdExchangeRate: 7.2,
      quotaDisplayType: "USD",
      managedProviderReady: true,
      autoGroups: [],
      groupRatio: {},
      usableGroup: {},
      vendors: [{ id: 1, name: "OpenAI", icon: "openai" }],
      supportedEndpoint: {},
      recommendedOrder: [],
      requestOrder: [],
      tokenOrder: [],
      models: [
        {
          modelName: "gpt-6-sol",
          description: "来自 api.oioibot.com 的高阶代码模型，擅长复杂重构",
          icon: "openai",
          vendorId: 1,
          quotaType: 0,
          modelRatio: 1,
          modelPrice: 0,
          completionRatio: 1,
          ownerBy: "openai",
          enableGroups: ["default"],
          supportedEndpointTypes: ["openai"],
          tags: ["旗舰"],
        },
      ],
    };

    const lookup = buildPricingModelLookup(pricing);
    const presentation = resolveModelPresentation({
      modelId: "gpt-6-sol",
      catalogEntry: { model: "gpt-6-sol", contextWindow: 262144 },
      pricingEntry: lookup.get("gpt-6-sol"),
      lang: "zh",
      isDefault: true,
    });

    expect(presentation.iconName).toBe("openai");
    expect(presentation.description).toContain("擅长复杂重构");
    expect(presentation.description).not.toContain("api.oioibot.com");
    expect(presentation.contextLabel).toBe("256K");
    expect(presentation.tag).toBe("旗舰");
    expect(presentation.isDefault).toBe(true);
  });

  it("formats context window sizes accurately without fabricating unknown values", () => {
    expect(formatContextWindowShort(262144)).toBe("256K");
    expect(formatContextWindowShort(200000)).toBe("200K");
    expect(formatContextWindowShort(131072)).toBe("128K");
    expect(formatContextWindowShort(1048576)).toBe("1M");
    expect(formatContextWindowShort(1000000)).toBe("1M");
    expect(formatContextWindowShort(undefined)).toBeNull();
    expect(formatContextWindowShort("")).toBeNull();
  });
});
