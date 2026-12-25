import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearCachedModelsDev } from "@/components/oioi/modelConfigUtils";
import {
  clearOiOiModelSyncContext,
  setOiOiModelSyncContext,
  syncManagedCodexModelsFromPlaza,
} from "@/components/oioi/oioiModelPlazaSync";
import type {
  OiOiModelPricingView,
  OiOiPricingModelItem,
  OiOiSaveModelConfigRequest,
  OiOiSaveModelConfigView,
} from "@/lib/api/oioiAccount";
import type { Provider } from "@/types";
import type { AppMode } from "@/types/proxy";

const mocks = vi.hoisted(() => ({
  getAllProviders: vi.fn<(app: string) => Promise<Record<string, Provider>>>(),
  getAppMode: vi.fn<(app: string) => Promise<{ mode: AppMode }>>(),
  listModelPricing: vi.fn<() => Promise<OiOiModelPricingView>>(),
  saveModelConfig:
    vi.fn<
      (req: OiOiSaveModelConfigRequest) => Promise<OiOiSaveModelConfigView>
    >(),
  fetchModelsDev: vi.fn(async () => ({})),
}));

vi.mock("@/lib/api/providers", () => ({
  providersApi: {
    getAll: mocks.getAllProviders,
  },
}));

vi.mock("@/lib/api/proxy", () => ({
  proxyApi: {
    getAppMode: mocks.getAppMode,
  },
}));

vi.mock("@/lib/api/oioiAccount", () => ({
  oioiAccountApi: {
    listModelPricing: mocks.listModelPricing,
    saveModelConfig: mocks.saveModelConfig,
  },
}));

vi.mock("@/lib/modelsDev", () => ({
  fetchModelsDev: mocks.fetchModelsDev,
  normalizeModelsDevModelId: (id: string) =>
    id.slice(id.lastIndexOf("/") + 1).toLowerCase(),
}));

function makePricingModel(
  modelName: string,
  enableGroups: string[] = ["auto", "default"],
  supportedEndpointTypes: string[] = ["openai"],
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
    enableGroups,
    supportedEndpointTypes,
    tags: [],
  };
}

function makePricing(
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
    autoGroups: ["default"],
    groupRatio: { default: 1 },
    usableGroup: { default: "默认" },
    vendors: [],
    supportedEndpoint: {},
    recommendedOrder: [],
    requestOrder: [],
    tokenOrder: [],
    models,
    ...overrides,
  };
}

function makeManagedProvider(options: {
  model?: string;
  catalogModels?: Array<{
    model: string;
    displayName?: string;
    contextWindow?: string;
  }>;
}): Provider {
  const model = options.model ?? "gpt-6-sol";
  return {
    id: "oioi-managed",
    name: "OiOi Codex",
    settingsConfig: {
      auth: { OPENAI_API_KEY: "sk-test" },
      config: `model_provider = "custom"\nmodel = "${model}"\n\n[model_providers.custom]\nbase_url = "https://api.oioibot.com/v1"\n`,
      ...(options.catalogModels
        ? { modelCatalog: { models: options.catalogModels } }
        : {}),
    },
  };
}

describe("oioiModelPlazaSync", () => {
  beforeEach(() => {
    clearOiOiModelSyncContext();
    clearCachedModelsDev();
    mocks.getAppMode.mockResolvedValue({ mode: "direct" });
    mocks.saveModelConfig.mockImplementation(async (req) => ({
      currentModel: req.defaultModel,
      catalogModels: (req.catalogModels ?? []).map((m) => m.model),
      mode: "direct",
      routingAutoEnabled: false,
      routingExited: false,
      routingError: null,
      catalogChanged: true,
    }));
  });

  afterEach(() => {
    clearOiOiModelSyncContext();
    clearCachedModelsDev();
    vi.clearAllMocks();
  });

  it("adds newly available plaza models, removes delisted ones, and preserves existing custom fields in direct mode", async () => {
    mocks.getAllProviders.mockResolvedValue({
      "oioi-managed": makeManagedProvider({
        model: "gpt-legacy-removed",
        catalogModels: [
          {
            model: "gpt-legacy-removed",
            displayName: "Removed Model",
          },
          {
            model: "gpt-6-sol",
            displayName: "Sol Flagship",
            contextWindow: "300000",
          },
        ],
      }),
    });
    mocks.listModelPricing.mockResolvedValue(
      makePricing(
        [
          makePricingModel("gpt-6-sol"),
          makePricingModel("gpt-6.3-astra"),
          makePricingModel("claude-sonnet-4"),
          makePricingModel("chatgpt-image"),
          makePricingModel("sora-video", ["auto"], ["openai-video"]),
        ],
        { recommendedOrder: ["gpt-6-sol", "gpt-6.3-astra"] },
      ),
    );

    const res = await syncManagedCodexModelsFromPlaza({
      currentGroup: "auto",
      bootstrapDefaultModel: "gpt-6-sol",
      bootstrapModels: ["gpt-6-sol"],
    });

    expect(res).toMatchObject({
      synced: true,
      changed: true,
      currentModel: "gpt-6-sol",
      modelIds: ["gpt-6-sol", "gpt-6.3-astra"],
      addedCount: 1,
      removedCount: 1,
    });

    expect(mocks.saveModelConfig).toHaveBeenCalledTimes(1);
    const saveReq = mocks.saveModelConfig.mock.calls[0][0];
    expect(saveReq.preserveActiveProvider).toBe(true);
    expect(saveReq.enableRouting).toBe(false);
    expect(saveReq.exitRouting).toBe(false);
    expect(saveReq.defaultModel).toBe("gpt-6-sol");
    expect(saveReq.catalogModels).toEqual([
      {
        model: "gpt-6-sol",
        displayName: "Sol Flagship",
        contextWindow: "300000",
        reasoningLevels: ["low", "medium", "high", "xhigh", "max", "ultra"],
      },
      {
        model: "gpt-6.3-astra",
        displayName: "gpt-6.3-astra",
        reasoningLevels: ["low", "medium", "high", "xhigh", "max", "ultra"],
      },
    ]);
  });

  it("includes all third-party models in route mode and trims back to Codex series on direct switch", async () => {
    setOiOiModelSyncContext({
      currentGroup: "auto",
      defaultModel: "gpt-6-sol",
      models: ["gpt-6-sol"],
      baseUrl: "https://api.oioibot.com/v1",
    });

    mocks.getAllProviders.mockResolvedValue({
      "oioi-managed": makeManagedProvider({
        model: "gpt-6-sol",
        catalogModels: [{ model: "gpt-6-sol" }],
      }),
    });
    mocks.listModelPricing.mockResolvedValue(
      makePricing([
        makePricingModel("gpt-6-sol"),
        makePricingModel("claude-opus-4"),
        makePricingModel("gemini-2.5-pro"),
      ]),
    );

    const routeRes = await syncManagedCodexModelsFromPlaza({
      mode: "route",
      force: true,
    });
    expect(routeRes).toMatchObject({
      synced: true,
      changed: true,
      modelIds: ["gpt-6-sol", "claude-opus-4", "gemini-2.5-pro"],
      addedCount: 2,
      removedCount: 0,
    });

    // 切回直连，此时默认模型已是第三方模型，应自动裁剪第三方模型并将默认模型回退到 Codex 默认
    mocks.getAllProviders.mockResolvedValue({
      "oioi-managed": makeManagedProvider({
        model: "claude-opus-4",
        catalogModels: [
          { model: "claude-opus-4" },
          { model: "gpt-6-sol" },
          { model: "gemini-2.5-pro" },
        ],
      }),
    });
    const directRes = await syncManagedCodexModelsFromPlaza({
      mode: "direct",
      force: true,
    });
    expect(directRes).toMatchObject({
      synced: true,
      changed: true,
      currentModel: "gpt-6-sol",
      modelIds: ["gpt-6-sol"],
      addedCount: 0,
      removedCount: 2,
    });
  });

  it("upgrades legacy Codex entries missing ultra once and skips subsequent syncs", async () => {
    const ultraLevels = ["low", "medium", "high", "xhigh", "max", "ultra"];
    mocks.getAllProviders.mockResolvedValueOnce({
      "oioi-managed": makeManagedProvider({
        model: "gpt-6-sol",
        catalogModels: [
          {
            model: "gpt-6-sol",
            reasoningLevels: ["low", "medium", "high", "xhigh", "max"],
          } as { model: string; displayName?: string; contextWindow?: string },
          { model: "claude-opus-4" },
        ],
      }),
    });
    mocks.listModelPricing.mockResolvedValue(
      makePricing([
        makePricingModel("gpt-6-sol"),
        makePricingModel("claude-opus-4"),
      ]),
    );

    const upgraded = await syncManagedCodexModelsFromPlaza({ mode: "route" });
    expect(upgraded).toMatchObject({
      synced: true,
      changed: true,
      currentModel: "gpt-6-sol",
    });
    expect(mocks.saveModelConfig).toHaveBeenCalledTimes(1);
    expect(mocks.saveModelConfig.mock.calls[0][0].catalogModels).toEqual([
      {
        model: "gpt-6-sol",
        displayName: "gpt-6-sol",
        reasoningLevels: ultraLevels,
      },
      {
        model: "claude-opus-4",
        displayName: "claude-opus-4",
      },
    ]);

    mocks.saveModelConfig.mockClear();
    mocks.getAllProviders.mockResolvedValueOnce({
      "oioi-managed": makeManagedProvider({
        model: "gpt-6-sol",
        catalogModels: [
          {
            model: "gpt-6-sol",
            reasoningLevels: ultraLevels,
          } as { model: string; displayName?: string; contextWindow?: string },
          { model: "claude-opus-4" },
        ],
      }),
    });

    const second = await syncManagedCodexModelsFromPlaza({ mode: "route" });
    expect(second).toMatchObject({
      synced: true,
      changed: false,
      currentModel: "gpt-6-sol",
    });
    expect(mocks.saveModelConfig).not.toHaveBeenCalled();
  });

  it("skips saveModelConfig when existing catalog and default model already match", async () => {
    mocks.getAllProviders.mockResolvedValue({
      "oioi-managed": makeManagedProvider({
        model: "gpt-6-sol",
        catalogModels: [
          {
            model: "gpt-6-sol",
            reasoningLevels: ["low", "medium", "high", "xhigh", "max", "ultra"],
          } as { model: string; displayName?: string; contextWindow?: string },
          {
            model: "gpt-6.3-astra",
            reasoningLevels: ["low", "medium", "high", "xhigh", "max", "ultra"],
          } as { model: string; displayName?: string; contextWindow?: string },
        ],
      }),
    });
    mocks.listModelPricing.mockResolvedValue(
      makePricing([
        makePricingModel("gpt-6-sol"),
        makePricingModel("gpt-6.3-astra"),
      ]),
    );

    const res = await syncManagedCodexModelsFromPlaza({ mode: "direct" });
    expect(res).toMatchObject({
      synced: true,
      changed: false,
      currentModel: "gpt-6-sol",
      addedCount: 0,
      removedCount: 0,
    });
    expect(mocks.saveModelConfig).not.toHaveBeenCalled();
  });

  it("preserves local catalog when plaza fails or returns zero usable chat models", async () => {
    mocks.getAllProviders.mockResolvedValue({
      "oioi-managed": makeManagedProvider({
        model: "gpt-6-sol",
        catalogModels: [{ model: "gpt-6-sol" }],
      }),
    });

    mocks.listModelPricing.mockRejectedValueOnce(new Error("network down"));
    const failRes = await syncManagedCodexModelsFromPlaza();
    expect(failRes).toEqual({
      synced: false,
      changed: false,
      skippedReason: "plaza-unavailable",
    });

    mocks.listModelPricing.mockResolvedValueOnce(
      makePricing([makePricingModel("chatgpt-image")]),
    );
    const emptyRes = await syncManagedCodexModelsFromPlaza();
    expect(emptyRes).toEqual({
      synced: false,
      changed: false,
      skippedReason: "empty-plaza",
    });
    expect(mocks.saveModelConfig).not.toHaveBeenCalled();
  });

  it("discards stale concurrent sync results when a newer mode sync runs", async () => {
    mocks.getAllProviders.mockResolvedValue({
      "oioi-managed": makeManagedProvider({
        model: "gpt-6-sol",
        catalogModels: [{ model: "gpt-6-sol" }],
      }),
    });

    let resolveSlowPlaza!: (val: OiOiModelPricingView) => void;
    const slowPricingPromise = new Promise<OiOiModelPricingView>((resolve) => {
      resolveSlowPlaza = resolve;
    });
    mocks.listModelPricing
      .mockReturnValueOnce(slowPricingPromise)
      .mockResolvedValueOnce(
        makePricing([
          makePricingModel("gpt-6-sol"),
          makePricingModel("claude-sonnet-4"),
        ]),
      );

    const pSlowDirect = syncManagedCodexModelsFromPlaza({ mode: "direct" });
    const pFastRoute = syncManagedCodexModelsFromPlaza({
      mode: "route",
      force: true,
    });

    const fastRes = await pFastRoute;
    expect(fastRes.synced).toBe(true);
    expect(fastRes.modelIds).toEqual(["gpt-6-sol", "claude-sonnet-4"]);

    resolveSlowPlaza(makePricing([makePricingModel("gpt-6-sol")]));
    const slowRes = await pSlowDirect;
    expect(slowRes).toEqual({
      synced: false,
      changed: false,
      skippedReason: "superseded",
    });
    expect(mocks.saveModelConfig).toHaveBeenCalledTimes(1);
    expect(
      mocks.saveModelConfig.mock.calls[0][0].catalogModels?.map((m) => m.model),
    ).toEqual(["gpt-6-sol", "claude-sonnet-4"]);
  });

  it("completes immediately without blocking when fetchModelsDev never resolves", async () => {
    mocks.fetchModelsDev.mockImplementationOnce(() => new Promise(() => {}));
    mocks.getAllProviders.mockResolvedValue({
      "oioi-managed": makeManagedProvider({
        model: "gpt-6-sol",
        catalogModels: [{ model: "gpt-6-sol" }],
      }),
    });
    mocks.listModelPricing.mockResolvedValue(
      makePricing([
        makePricingModel("gpt-6-sol"),
        makePricingModel("claude-sonnet-4"),
      ]),
    );

    const res = await syncManagedCodexModelsFromPlaza({
      mode: "route",
      force: true,
    });

    expect(res).toMatchObject({
      synced: true,
      changed: true,
      modelIds: ["gpt-6-sol", "claude-sonnet-4"],
    });
    expect(mocks.fetchModelsDev).toHaveBeenCalledTimes(1);
    expect(mocks.saveModelConfig).toHaveBeenCalledTimes(1);
  });

  it("reuses cached pricing when preferCachedPricing is true and refetches after context clear", async () => {
    mocks.getAllProviders.mockResolvedValue({
      "oioi-managed": makeManagedProvider({
        model: "gpt-6-sol",
        catalogModels: [{ model: "gpt-6-sol" }],
      }),
    });
    mocks.listModelPricing.mockResolvedValue(
      makePricing([
        makePricingModel("gpt-6-sol"),
        makePricingModel("claude-sonnet-4"),
      ]),
    );

    await syncManagedCodexModelsFromPlaza({ mode: "direct", force: true });
    expect(mocks.listModelPricing).toHaveBeenCalledTimes(1);

    const cachedRes = await syncManagedCodexModelsFromPlaza({
      mode: "route",
      preferCachedPricing: true,
      force: true,
    });
    expect(cachedRes).toMatchObject({
      synced: true,
      changed: true,
      modelIds: ["gpt-6-sol", "claude-sonnet-4"],
    });
    expect(mocks.listModelPricing).toHaveBeenCalledTimes(1);

    clearOiOiModelSyncContext();
    await syncManagedCodexModelsFromPlaza({
      mode: "direct",
      preferCachedPricing: true,
      force: true,
    });
    expect(mocks.listModelPricing).toHaveBeenCalledTimes(2);
  });
});
