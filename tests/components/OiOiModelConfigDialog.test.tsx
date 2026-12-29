import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  OiOiModelConfigDialog,
  type OiOiModelConfigDialogProps,
} from "@/components/oioi/OiOiModelConfigDialog";
import type {
  OiOiModelPricingView,
  OiOiPricingModelItem,
  OiOiSaveModelConfigRequest,
  OiOiSaveModelConfigView,
} from "@/lib/api/oioiAccount";
import {
  dismissCodexRestartReminder,
  getCodexRestartReminder,
} from "@/utils/codexRestartReminder";

const mocks = vi.hoisted(() => ({
  listModelPricing: vi.fn<() => Promise<OiOiModelPricingView>>(),
  fetchModels: vi.fn<() => Promise<string[]>>(),
  saveModelConfig:
    vi.fn<
      (request: OiOiSaveModelConfigRequest) => Promise<OiOiSaveModelConfigView>
    >(),
  fetchModelsDev: vi.fn(async () => ({})),
  toastSuccess: vi.fn<(msg: string) => void>(),
  toastWarning: vi.fn<(msg: string) => void>(),
  toastError: vi.fn<(msg: string) => void>(),
}));

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) => {
        if (options && typeof options.defaultValue === "string") {
          let out = options.defaultValue;
          for (const [k, v] of Object.entries(options)) {
            if (k !== "defaultValue") {
              out = out.replace(`{{${k}}}`, String(v));
            }
          }
          return out;
        }
        return key;
      },
      i18n: {
        language: "zh",
        resolvedLanguage: "zh",
      },
    }),
  };
});

vi.mock("@/lib/api/oioiAccount", () => ({
  oioiAccountApi: {
    listModelPricing: mocks.listModelPricing,
    fetchModels: mocks.fetchModels,
    saveModelConfig: mocks.saveModelConfig,
  },
}));

vi.mock("@/lib/modelsDev", () => ({
  fetchModelsDev: mocks.fetchModelsDev,
  normalizeModelsDevModelId: (id: string) =>
    id.slice(id.lastIndexOf("/") + 1).toLowerCase(),
}));

vi.mock("@/lib/toast", () => ({
  toast: {
    success: mocks.toastSuccess,
    warning: mocks.toastWarning,
    error: mocks.toastError,
    info: vi.fn(),
  },
}));

function makePricingItem(modelName: string): OiOiPricingModelItem {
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
    supportedEndpointTypes: ["openai"],
    tags: [],
  };
}

function makePricingResponse(names: string[]): OiOiModelPricingView {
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
    models: names.map(makePricingItem),
  };
}

function renderDialog(
  overrides: Partial<OiOiModelConfigDialogProps> = {},
): OiOiModelConfigDialogProps {
  const props: OiOiModelConfigDialogProps = {
    open: true,
    onOpenChange: vi.fn(),
    currentGroup: "auto",
    currentModel: "gpt-6-sol",
    bootstrapDefaultModel: "gpt-6-sol",
    bootstrapModels: ["gpt-6-sol", "gpt-5.3-codex"],
    managedBaseUrl: "https://api.oioibot.com/v1",
    appMode: "direct",
    onSaved: vi.fn(),
    ...overrides,
  };
  render(<OiOiModelConfigDialog {...props} />);
  return props;
}

describe("OiOiModelConfigDialog", () => {
  beforeEach(() => {
    dismissCodexRestartReminder();
    mocks.listModelPricing.mockResolvedValue(
      makePricingResponse([
        "gpt-6-sol",
        "gpt-5.3-codex",
        "gpt-6-astra",
        "gemini-4-carbon",
        "claude-opus-5-5",
        "chatgpt-image",
        "gemini-nano-banana-2.1",
        "gemini-3-pro-image-preview",
      ]),
    );
    mocks.fetchModels.mockResolvedValue([
      "gpt-6-sol",
      "gpt-5.3-codex",
      "gpt-6-astra",
      "gemini-4-carbon",
      "claude-opus-5-5",
      "chatgpt-image",
      "gemini-nano-banana-2.1",
      "gemini-3-pro-image-preview",
    ]);
    mocks.saveModelConfig.mockImplementation(async (req) => ({
      currentModel: req.defaultModel,
      catalogModels: (req.catalogModels ?? []).map((m) => m.model),
      mode: req.enableRouting ? "route" : req.exitRouting ? "direct" : "direct",
      routingAutoEnabled: Boolean(req.enableRouting),
      routingExited: Boolean(req.exitRouting),
      routingError: null,
      catalogChanged: (req.catalogModels?.length ?? 0) > 0,
    }));
  });

  afterEach(() => {
    cleanup();
    dismissCodexRestartReminder();
    vi.clearAllMocks();
  });

  it("prioritizes model plaza list, defaults to Codex series only, filters chatgpt-image, and persists explicit catalogModels in direct mode", async () => {
    const props = renderDialog();

    await waitFor(() => {
      expect(screen.getByLabelText("gpt-6-astra")).toBeChecked();
    });

    expect(mocks.listModelPricing).toHaveBeenCalledTimes(1);
    expect(mocks.fetchModels).not.toHaveBeenCalled();

    expect(screen.getByLabelText("gpt-6-sol")).toBeChecked();
    expect(screen.getByLabelText("gpt-5.3-codex")).toBeChecked();
    expect(screen.getByLabelText("gemini-4-carbon")).not.toBeChecked();
    expect(screen.getByLabelText("claude-opus-5-5")).not.toBeChecked();
    expect(screen.queryByLabelText("chatgpt-image")).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("gemini-nano-banana-2.1"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("gemini-3-pro-image-preview"),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "保存配置" }));

    await waitFor(() => {
      expect(mocks.saveModelConfig).toHaveBeenCalledTimes(1);
    });

    const callArg = mocks.saveModelConfig.mock.calls[0][0];
    expect(callArg.defaultModel).toBe("gpt-6-sol");
    expect(callArg.enableRouting).toBe(false);
    expect(callArg.exitRouting).toBe(false);
    expect(callArg.catalogModels?.map((m) => m.model)).toEqual([
      "gpt-6-sol",
      "gpt-5.3-codex",
      "gpt-6-astra",
    ]);
    expect(props.onSaved).toHaveBeenCalledTimes(1);
    expect(props.onOpenChange).toHaveBeenCalledWith(false);
  });

  it("falls back to fetchModels when listModelPricing fails", async () => {
    mocks.listModelPricing.mockRejectedValueOnce(
      new Error("pricing unavailable"),
    );
    renderDialog();

    await waitFor(() => {
      expect(mocks.fetchModels).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText("gpt-6-astra")).toBeChecked();
    });
  });

  it("supports one-click Sync Plaza alignment in route mode while preserving manual adjustments", async () => {
    renderDialog({
      appMode: "route",
      currentModel: "gpt-6-sol",
      managedCatalogEntries: [{ model: "gpt-6-sol" }],
    });

    await waitFor(() => {
      expect(mocks.listModelPricing).toHaveBeenCalledTimes(1);
    });

    expect(screen.getByLabelText("gemini-4-carbon")).not.toBeChecked();
    expect(screen.getByLabelText("claude-opus-5-5")).not.toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "同步模型广场" }));

    await waitFor(() => {
      expect(screen.getByLabelText("gemini-4-carbon")).toBeChecked();
      expect(screen.getByLabelText("claude-opus-5-5")).toBeChecked();
      expect(screen.getByLabelText("gpt-6-astra")).toBeChecked();
    });

    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      expect.stringContaining("已按模型广场对齐 5 个模型"),
    );

    // 对齐后仍允许手动取消勾选特定模型
    fireEvent.click(screen.getByLabelText("claude-opus-5-5"));
    expect(screen.getByLabelText("claude-opus-5-5")).not.toBeChecked();
  });

  it("shows auto-routing notice when selecting gemini-4-carbon and sets enableRouting: true on save", async () => {
    renderDialog();

    const geminiCheckbox = await screen.findByLabelText("gemini-4-carbon");
    fireEvent.click(geminiCheckbox);

    expect(
      screen.getByText(/已包含扩展模型，保存后将自动开启路由模式/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "保存配置" }));

    await waitFor(() => {
      expect(mocks.saveModelConfig).toHaveBeenCalledTimes(1);
    });

    const callArg = mocks.saveModelConfig.mock.calls[0][0];
    expect(callArg.enableRouting).toBe(true);
    expect(callArg.exitRouting).toBe(false);
    expect(callArg.catalogModels?.map((m) => m.model)).toContain(
      "gemini-4-carbon",
    );
    expect(callArg.catalogModels?.[0].model).toBe("gpt-6-sol");
    expect(getCodexRestartReminder()?.summary).toContain("自动开启路由模式");
  });

  it("keeps routing mode when unchecking extended models in route mode", async () => {
    renderDialog({
      appMode: "route",
      currentModel: "gemini-4-carbon",
      managedCatalogEntries: [
        { model: "gemini-4-carbon" },
        { model: "gpt-6-sol" },
      ],
    });

    const geminiCheckbox = await screen.findByLabelText("gemini-4-carbon");
    fireEvent.click(geminiCheckbox);

    expect(
      screen.getByText(/当前路由模式将保持不变；如需切回直连/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "保存配置" }));

    await waitFor(() => {
      expect(mocks.saveModelConfig).toHaveBeenCalledTimes(1);
    });
    const callArg = mocks.saveModelConfig.mock.calls[0][0];
    expect(callArg.defaultModel).toBe("gpt-6-sol");
    expect(callArg.enableRouting).toBe(false);
    expect(callArg.exitRouting).toBe(false);
  });

  it("resets catalog to plaza Codex models and exits routing when clicking reset button in route mode", async () => {
    renderDialog({
      appMode: "route",
      currentModel: "claude-opus-5-5",
      managedCatalogEntries: [
        { model: "claude-opus-5-5" },
        { model: "gpt-6-sol" },
      ],
    });

    await waitFor(() => {
      expect(mocks.listModelPricing).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole("button", { name: "恢复默认并切回直连" }));

    await waitFor(() => {
      expect(mocks.saveModelConfig).toHaveBeenCalledTimes(1);
    });
    const callArg = mocks.saveModelConfig.mock.calls[0][0];
    expect(callArg.defaultModel).toBe("gpt-6-sol");
    expect(callArg.enableRouting).toBe(false);
    expect(callArg.exitRouting).toBe(true);
    expect(callArg.catalogModels?.map((m) => m.model)).toEqual([
      "gpt-6-sol",
      "gpt-5.3-codex",
      "gpt-6-astra",
    ]);
    expect(getCodexRestartReminder()?.summary).toContain("切回直连模式");
  });

  it("shows warning toast when saveModelConfig returns routingError without dropping onSaved", async () => {
    mocks.saveModelConfig.mockResolvedValue({
      currentModel: "gemini-4-carbon",
      catalogModels: ["gemini-4-carbon", "gpt-6-sol"],
      mode: "direct",
      routingAutoEnabled: false,
      routingExited: false,
      routingError: "端口 15721 已被占用",
      catalogChanged: true,
    });
    const props = renderDialog();

    const geminiCheckbox = await screen.findByLabelText("gemini-4-carbon");
    fireEvent.click(geminiCheckbox);
    fireEvent.click(screen.getByRole("button", { name: "保存配置" }));

    await waitFor(() => {
      expect(mocks.toastWarning).toHaveBeenCalledWith(
        expect.stringContaining("端口 15721 已被占用"),
      );
    });
    expect(props.onSaved).toHaveBeenCalledTimes(1);
    expect(props.onOpenChange).toHaveBeenCalledWith(false);
  });
});
