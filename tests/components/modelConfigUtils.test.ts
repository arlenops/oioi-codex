import { describe, expect, it } from "vitest";
import {
  buildCatalogEntriesForSave,
  buildModelConfigGroups,
  extractPlazaModels,
  isCodexSeriesModel,
  isGptImageModel,
  isHiddenOiOiModel,
  isNonChatEndpointTypes,
  isUnsupportedCodexModel,
  requiresRoutingForSelection,
  resolvePlazaSyncedModels,
  sameModelIdSet,
} from "@/components/oioi/modelConfigUtils";
import type {
  OiOiModelPricingView,
  OiOiPricingModelItem,
} from "@/lib/api/oioiAccount";
import type { ModelsDevResponse } from "@/lib/modelsDev";

function makePricingModel(
  modelName: string,
  overrides: Partial<OiOiPricingModelItem> = {},
): OiOiPricingModelItem {
  return {
    modelName,
    description: "",
    icon: "",
    vendorId: 1,
    quotaType: 0,
    modelRatio: 1,
    modelPrice: 0,
    completionRatio: 1,
    ownerBy: "",
    enableGroups: ["auto", "default"],
    supportedEndpointTypes: ["openai", "openai-response"],
    tags: [],
    ...overrides,
  };
}

function makePricingView(
  models: OiOiPricingModelItem[],
  overrides: Partial<OiOiModelPricingView> = {},
): OiOiModelPricingView {
  return {
    siteUrl: "https://api.oioibot.com",
    pricingUrl: "https://api.oioibot.com/pricing",
    fetchedAt: 1700000000,
    quotaPerUnit: 500000,
    usdExchangeRate: 1,
    quotaDisplayType: "USD",
    currentModel: "gpt-6-sol",
    managedProviderReady: true,
    autoGroups: ["default", "codex"],
    groupRatio: { default: 1, codex: 1 },
    usableGroup: { default: "默认", codex: "Codex" },
    vendors: [],
    supportedEndpoint: {},
    recommendedOrder: [],
    requestOrder: [],
    tokenOrder: [],
    models,
    ...overrides,
  };
}

describe("modelConfigUtils", () => {
  it("filters non-chat image/embedding/speech/video models while keeping chat models", () => {
    const blocked = [
      "chatgpt-image",
      "gpt-image-1",
      "gpt-image-2.5-sunburst",
      "dall-e-3",
      "gemini-nano-banana-2.1",
      "nano-banana",
      "nano-banana-pro",
      "gemini-3-pro-image-preview",
      "gemini-3.1-flash-image-preview",
      "text-embedding-3-large",
      "whisper-1",
      "tts-1",
      "omni-moderation-latest",
      "bge-reranker-v2",
      "sora-2",
      "gpt-4o-realtime-preview",
    ];
    for (const id of blocked) {
      expect(isUnsupportedCodexModel(id)).toBe(true);
    }

    const allowed = [
      "gpt-6-astra",
      "gpt-5.3-codex",
      "claude-opus-5-5",
      "gemini-4-carbon",
      "gpt-4o-vision",
      "qwen3-coder",
    ];
    for (const id of allowed) {
      expect(isUnsupportedCodexModel(id)).toBe(false);
    }
  });

  it("classifies Codex series vs extended models using naming rules and bootstrapModels", () => {
    const bootstrapModels = [
      "gpt-6-sol",
      "sol-6-fast",
      "claude-opus-5-5",
      "gemini-4-carbon",
      "deepseek-v3",
      "grok-4",
    ];

    expect(isCodexSeriesModel("gpt-6-astra", bootstrapModels)).toBe(true);
    expect(isCodexSeriesModel("gpt-5.3-codex", bootstrapModels)).toBe(true);
    expect(isCodexSeriesModel("o3", bootstrapModels)).toBe(true);
    expect(isCodexSeriesModel("o4-mini", bootstrapModels)).toBe(true);
    expect(isCodexSeriesModel("openai/gpt-5.4", bootstrapModels)).toBe(true);

    // 明确的第三方家族即使在 bootstrapModels 中也视为扩展模型（保存会触发路由模式）
    expect(isCodexSeriesModel("claude-opus-5-5", bootstrapModels)).toBe(false);
    expect(isCodexSeriesModel("gemini-4-carbon", bootstrapModels)).toBe(false);
    expect(isCodexSeriesModel("deepseek-v3", bootstrapModels)).toBe(false);
    expect(isCodexSeriesModel("grok-4", bootstrapModels)).toBe(false);

    // 后端显式下发的 Codex 自定义别名归为 Codex 系列；不在下发列表中的未知别名归为扩展模型
    expect(isCodexSeriesModel("sol-6-fast", bootstrapModels)).toBe(true);
    expect(isCodexSeriesModel("custom-unknown-model", bootstrapModels)).toBe(
      false,
    );

    expect(
      requiresRoutingForSelection(
        ["gpt-6-sol", "sol-6-fast"],
        "gpt-6-sol",
        bootstrapModels,
      ),
    ).toBe(false);
    expect(
      requiresRoutingForSelection(
        ["gpt-6-sol", "gemini-4-carbon"],
        "gpt-6-sol",
        bootstrapModels,
      ),
    ).toBe(true);
    expect(
      requiresRoutingForSelection(
        ["gpt-6-sol"],
        "claude-opus-5-5",
        bootstrapModels,
      ),
    ).toBe(true);
  });

  it("groups models, tracks filtered non-chat models, retains selected unsupported items, and marks group availability only when upstream succeeded", () => {
    const groups = buildModelConfigGroups({
      bootstrapModels: ["gpt-6-sol"],
      upstreamModels: ["gpt-6-astra", "gemini-4-carbon", "chatgpt-image"],
      existingSelected: ["gpt-6-sol", "chatgpt-image", "claude-legacy"],
      currentModel: "gpt-6-sol",
      upstreamLoaded: true,
    });

    expect(groups.filteredOutCount).toBe(0);
    expect(groups.codexModels.map((m) => m.id)).toEqual([
      "gpt-6-sol",
      "gpt-6-astra",
    ]);
    expect(groups.extendedModels).toEqual([
      {
        id: "chatgpt-image",
        isCodexSeries: false,
        unsupported: true,
        unavailableInGroup: false,
      },
      {
        id: "claude-legacy",
        isCodexSeries: false,
        unsupported: false,
        unavailableInGroup: true,
      },
      {
        id: "gemini-4-carbon",
        isCodexSeries: false,
        unsupported: false,
        unavailableInGroup: false,
      },
    ]);

    const filteredGroups = buildModelConfigGroups({
      bootstrapModels: ["gpt-6-sol"],
      upstreamModels: ["chatgpt-image", "sora-2", "gpt-6-astra"],
      existingSelected: [],
      currentModel: "gpt-6-sol",
      upstreamLoaded: true,
    });
    expect(filteredGroups.filteredOutCount).toBe(2);
    expect(filteredGroups.defaultCodexIds).toEqual([
      "gpt-6-sol",
      "gpt-6-astra",
    ]);

    // 上游拉取未成功时不误标当前分组不可用
    const failedUpstream = buildModelConfigGroups({
      bootstrapModels: ["gpt-6-sol"],
      upstreamModels: [],
      existingSelected: ["claude-legacy"],
      currentModel: "gpt-6-sol",
      upstreamLoaded: false,
    });
    expect(failedUpstream.extendedModels[0].unavailableInGroup).toBe(false);
  });

  it("builds catalog entries with default model first, preserving custom fields and filling empty metadata", () => {
    const modelsDev: ModelsDevResponse = {
      google: {
        id: "google",
        api: "https://generativelanguage.googleapis.com/v1beta",
        models: {
          "gemini-4-carbon": {
            id: "gemini-4-carbon",
            reasoning: true,
            limit: { context: 1048576 },
            modalities: { input: ["text", "image"] },
            reasoning_options: [
              { type: "effort", values: ["low", "medium", "high"] },
            ],
          },
        },
      },
      openai: {
        id: "openai",
        api: "https://api.openai.com/v1",
        models: {
          "gpt-6-astra": {
            id: "gpt-6-astra",
            reasoning: true,
            limit: { context: 1000000 },
            modalities: { input: ["text", "image"] },
            reasoning_options: [
              { type: "effort", values: ["low", "medium", "high", "max"] },
            ],
          },
        },
      },
      openrouter: {
        id: "openrouter",
        api: "https://openrouter.ai/api/v1",
        models: {
          "google/gemini-4-carbon": {
            id: "google/gemini-4-carbon",
            canonical_model_id: "google/gemini-4-carbon",
          },
          "openai/gpt-6-astra": {
            id: "openai/gpt-6-astra",
            canonical_model_id: "openai/gpt-6-astra",
          },
        },
      },
    };

    const entries = buildCatalogEntriesForSave({
      selectedIds: ["gpt-6-astra", "gemini-4-carbon"],
      defaultModel: "gemini-4-carbon",
      existingEntries: [
        {
          model: "gpt-6-astra",
          displayName: "Custom Astra",
          contextWindow: "300000",
        },
      ],
      baseUrl: "https://api.oioibot.com/v1",
      modelsDev,
    });

    expect(entries).toHaveLength(2);
    expect(entries[0]).toEqual({
      model: "gemini-4-carbon",
      displayName: "gemini-4-carbon",
      contextWindow: "1048576",
      reasoningLevels: ["low", "medium", "high"],
      inputModalities: ["text", "image"],
    });
    // 保留用户已填写的 displayName 和 contextWindow，仅补全空着的 reasoningLevels/inputModalities（Codex 系列保留 models.dev 档位并默认补齐 ultra）
    expect(entries[1]).toEqual({
      model: "gpt-6-astra",
      displayName: "Custom Astra",
      contextWindow: "300000",
      reasoningLevels: ["low", "medium", "high", "max", "ultra"],
      inputModalities: ["text", "image"],
    });

    expect(sameModelIdSet(["gpt-6-sol", "gpt-5"], ["gpt-5", "gpt-6-sol"])).toBe(
      true,
    );
    expect(sameModelIdSet(["gpt-6-sol"], ["gpt-6-astra"])).toBe(false);
  });

  it("ensures ultra for Codex models without modelsDev, upgrades legacy entries, respects bootstrap aliases and reasoning=false", () => {
    const modelsDev: ModelsDevResponse = {
      openai: {
        id: "openai",
        api: "https://api.openai.com/v1",
        models: {
          "gpt-4o": {
            id: "gpt-4o",
            reasoning: false,
            limit: { context: 128000 },
          },
        },
      },
      openrouter: {
        id: "openrouter",
        api: "https://openrouter.ai/api/v1",
        models: {
          "openai/gpt-4o": {
            id: "openai/gpt-4o",
            canonical_model_id: "openai/gpt-4o",
          },
        },
      },
    };

    const entries = buildCatalogEntriesForSave({
      selectedIds: [
        "gpt-6.3-astra",
        "gpt-6-sol",
        "sol-6-fast",
        "gpt-4o",
        "claude-opus-5-5",
      ],
      defaultModel: "gpt-6.3-astra",
      existingEntries: [
        {
          model: "gpt-6-sol",
          displayName: "gpt-6-sol",
          reasoningLevels: ["low", "medium", "high", "xhigh", "max"],
        },
      ],
      baseUrl: "https://api.oioibot.com/v1",
      modelsDev,
      bootstrapModels: ["sol-6-fast"],
    });

    expect(entries).toEqual([
      {
        model: "gpt-6.3-astra",
        displayName: "gpt-6.3-astra",
        reasoningLevels: ["low", "medium", "high", "xhigh", "max", "ultra"],
      },
      {
        model: "gpt-6-sol",
        displayName: "gpt-6-sol",
        reasoningLevels: ["low", "medium", "high", "xhigh", "max", "ultra"],
      },
      {
        model: "sol-6-fast",
        displayName: "sol-6-fast",
        reasoningLevels: ["low", "medium", "high", "xhigh", "max", "ultra"],
      },
      {
        model: "gpt-4o",
        displayName: "gpt-4o",
        contextWindow: "128000",
      },
      {
        model: "claude-opus-5-5",
        displayName: "claude-opus-5-5",
      },
    ]);
  });

  it("identifies GPT image models and hides non-GPT incompatible models in OiOi views", () => {
    for (const id of [
      "chatgpt-image",
      "gpt-image-1",
      "gpt-image-1.5",
      "gpt-image-2",
      "gpt-image-2.5-sunburst",
      "dall-e-3",
      "openai/gpt-image-1.5",
    ]) {
      expect(isGptImageModel(id)).toBe(true);
      expect(isHiddenOiOiModel(id)).toBe(false);
    }

    for (const id of [
      "gemini-nano-banana-2.1",
      "nano-banana",
      "gemini-3-pro-image-preview",
      "gemini-3.1-flash-image-preview",
      "imagen-3.0",
      "flux-pro",
      "sora-2",
    ]) {
      expect(isGptImageModel(id)).toBe(false);
      expect(isHiddenOiOiModel(id)).toBe(true);
    }

    for (const id of ["gpt-6-sol", "gpt-5.3-codex", "gemini-4-carbon"]) {
      expect(isGptImageModel(id)).toBe(false);
      expect(isHiddenOiOiModel(id)).toBe(false);
    }
  });

  it("extracts plaza models by group, order, and chat-capability while falling back when group matches nothing", () => {
    expect(isNonChatEndpointTypes(["image-generation"])).toBe(true);
    expect(isNonChatEndpointTypes(["openai", "image-generation"])).toBe(false);
    expect(isNonChatEndpointTypes([])).toBe(false);

    const pricing = makePricingView(
      [
        makePricingModel("gemini-2.5-pro", {
          enableGroups: ["auto", "default"],
        }),
        makePricingModel("claude-sonnet-4", { enableGroups: ["vip"] }),
        makePricingModel("gpt-6-sol", { enableGroups: ["default"] }),
        makePricingModel("gpt-6.3-astra", { enableGroups: ["auto"] }),
        makePricingModel("chatgpt-image", { enableGroups: ["default"] }),
        makePricingModel("custom-mj", {
          enableGroups: ["default"],
          supportedEndpointTypes: ["midjourney"],
        }),
        makePricingModel("claude-haiku", { enableGroups: ["default"] }),
      ],
      {
        autoGroups: ["default", "codex"],
        recommendedOrder: ["gpt-6-sol", "claude-haiku"],
        requestOrder: ["gemini-2.5-pro"],
        tokenOrder: ["gpt-6.3-astra"],
      },
    );

    const extracted = extractPlazaModels(pricing, {
      currentGroup: "auto",
      bootstrapModels: ["gpt-6-sol"],
    });

    // auto 分组会匹配 enableGroups 中的 "auto" 或 autoGroups ("default", "codex")，并排除 vip 专属模型
    expect(extracted.allGroupModels).toEqual([
      "gpt-6-sol",
      "claude-haiku",
      "gemini-2.5-pro",
      "gpt-6.3-astra",
      "chatgpt-image",
      "custom-mj",
    ]);
    expect(extracted.codexModels).toEqual(["gpt-6-sol", "gpt-6.3-astra"]);
    expect(extracted.thirdPartyModels).toEqual([
      "claude-haiku",
      "gemini-2.5-pro",
    ]);

    // 分组没有任何匹配项时安全降级回全站模型
    const fallbackExtracted = extractPlazaModels(pricing, {
      currentGroup: "non-existent-group",
      bootstrapModels: ["gpt-6-sol"],
    });
    expect(fallbackExtracted.thirdPartyModels).toContain("claude-sonnet-4");
  });

  it("resolves plaza synced targets per mode, keeps valid defaults, and returns null when plaza is empty", () => {
    const pricing = makePricingView([
      makePricingModel("gpt-6-sol"),
      makePricingModel("gpt-6.3-astra"),
      makePricingModel("claude-sonnet-4"),
      makePricingModel("gemini-2.5-pro"),
    ]);

    expect(
      resolvePlazaSyncedModels({
        pricing,
        mode: "direct",
        currentGroup: "auto",
        currentModel: "claude-sonnet-4",
        bootstrapDefaultModel: "gpt-6-sol",
        bootstrapModels: ["gpt-6-sol"],
      }),
    ).toEqual({
      modelIds: ["gpt-6-sol", "gpt-6.3-astra"],
      defaultModel: "gpt-6-sol",
      codexCount: 2,
      thirdPartyCount: 2,
    });

    expect(
      resolvePlazaSyncedModels({
        pricing,
        mode: "route",
        currentGroup: "auto",
        currentModel: "claude-sonnet-4",
        bootstrapDefaultModel: "gpt-6-sol",
        bootstrapModels: ["gpt-6-sol"],
      }),
    ).toEqual({
      modelIds: [
        "gpt-6-sol",
        "gpt-6.3-astra",
        "claude-sonnet-4",
        "gemini-2.5-pro",
      ],
      defaultModel: "claude-sonnet-4",
      codexCount: 2,
      thirdPartyCount: 2,
    });

    // 空广场或全为非对话模型时返回 null，避免误删本地配置
    expect(
      resolvePlazaSyncedModels({
        pricing: makePricingView([makePricingModel("chatgpt-image")]),
        mode: "route",
        currentGroup: "auto",
      }),
    ).toBeNull();
  });
});
