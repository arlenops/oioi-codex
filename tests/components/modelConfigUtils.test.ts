import { describe, expect, it } from "vitest";
import {
  buildCatalogEntriesForSave,
  buildModelConfigGroups,
  isCodexSeriesModel,
  isGptImageModel,
  isHiddenOiOiModel,
  isUnsupportedCodexModel,
  requiresRoutingForSelection,
  sameModelIdSet,
} from "@/components/oioi/modelConfigUtils";
import type { ModelsDevResponse } from "@/lib/modelsDev";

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
    // 保留用户已填写的 displayName 和 contextWindow，仅补全空着的 reasoningLevels/inputModalities
    expect(entries[1]).toEqual({
      model: "gpt-6-astra",
      displayName: "Custom Astra",
      contextWindow: "300000",
      reasoningLevels: ["low", "medium", "high", "max"],
      inputModalities: ["text", "image"],
    });

    expect(sameModelIdSet(["gpt-6-sol", "gpt-5"], ["gpt-5", "gpt-6-sol"])).toBe(
      true,
    );
    expect(sameModelIdSet(["gpt-6-sol"], ["gpt-6-astra"])).toBe(false);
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
});
