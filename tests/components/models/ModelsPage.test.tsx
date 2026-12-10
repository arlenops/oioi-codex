import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ModelsPage } from "@/components/models/ModelsPage";
import type { OiOiModelPricingView } from "@/lib/api/oioiAccount";
import { createTestQueryClient } from "../../utils/testQueryClient";

const mocks = vi.hoisted(() => ({
  listModelPricing: vi.fn(),
  getSession: vi.fn(),
  status: vi.fn(),
  setModel: vi.fn(),
  openExternal: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params
        ? `${key}(${Object.entries(params)
            .map(([k, v]) => `${k}=${String(v)}`)
            .join(",")})`
        : key,
    i18n: { resolvedLanguage: "zh" },
  }),
}));

vi.mock("@/lib/api/oioiAccount", () => ({
  oioiAccountApi: {
    listModelPricing: mocks.listModelPricing,
    getSession: mocks.getSession,
    status: mocks.status,
    setModel: mocks.setModel,
  },
}));

vi.mock("@/lib/api", () => ({
  settingsApi: {
    openExternal: mocks.openExternal,
  },
}));

vi.mock("@/lib/toast", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
  },
}));

const SAMPLE_PRICING: OiOiModelPricingView = {
  siteUrl: "https://api.oioibot.com",
  pricingUrl: "https://api.oioibot.com/pricing",
  fetchedAt: 1733040000,
  quotaPerUnit: 500000,
  usdExchangeRate: 1,
  quotaDisplayType: "CNY",
  currentModel: "gpt-6-sol",
  managedProviderReady: true,
  autoGroups: ["default", "claude code"],
  groupRatio: {
    default: 1,
    "claude code": 2,
    image: 1,
    "VIP-T1": 1,
  },
  usableGroup: {
    default: "默认渠道",
    "claude code": "VIP 高速渠道",
    image: "画图专用",
    "VIP-T1": "",
  },
  vendors: [
    { id: 1, name: "Gemini", icon: "Gemini.Color" },
    { id: 2, name: "Openai", icon: "OpenAI" },
    { id: 3, name: "Claude", icon: "Claude.Color" },
  ],
  supportedEndpoint: {
    openai: { path: "/v1/chat/completions", method: "POST" },
    anthropic: { path: "/v1/messages", method: "POST" },
    "image-generation": { path: "/v1/images/generations", method: "POST" },
  },
  recommendedOrder: [],
  requestOrder: ["gpt-6-sol", "gpt-6-astra", "claude-opus-4-6", "gpt-image-2"],
  tokenOrder: [],
  models: [
    {
      modelName: "gpt-6-sol",
      description: "Codex default model",
      icon: "OpenAI",
      vendorId: 2,
      quotaType: 0,
      modelRatio: 1,
      modelPrice: 0,
      completionRatio: 5,
      ownerBy: "",
      enableGroups: ["default"],
      supportedEndpointTypes: ["openai"],
      billingMode: "tiered_expr",
      billingExpr: 'tier("base", p * 2 + c * 10 + cr * 0.2)',
      tags: [],
    },
    {
      modelName: "gpt-6-astra",
      description: "Flagship reasoning and computer use",
      icon: "OpenAI",
      vendorId: 2,
      quotaType: 0,
      modelRatio: 37.5,
      modelPrice: 0,
      completionRatio: 2,
      ownerBy: "",
      enableGroups: ["default"],
      supportedEndpointTypes: ["openai"],
      billingMode: "tiered_expr",
      billingExpr:
        'len <= 272000 ? tier("standard", p * 10 + c * 50 + cr * 1) : tier("long_context", p * 20 + c * 75 + cr * 2)',
      tags: [],
    },
    {
      modelName: "claude-opus-4-6",
      description: "Anthropic flagship model",
      icon: "Claude.Color",
      vendorId: 3,
      quotaType: 0,
      modelRatio: 2.5,
      modelPrice: 0,
      completionRatio: 5,
      ownerBy: "",
      enableGroups: ["claude code"],
      supportedEndpointTypes: ["anthropic"],
      billingMode: null,
      billingExpr: null,
      tags: [],
    },
    {
      modelName: "gpt-image-2",
      description: "Image generation model",
      icon: "OpenAI",
      vendorId: 2,
      quotaType: 1,
      modelRatio: 0,
      modelPrice: 0.15,
      completionRatio: 0,
      ownerBy: "",
      enableGroups: ["default", "image"],
      supportedEndpointTypes: ["image-generation"],
      billingMode: "tiered_expr",
      billingExpr:
        '(tier("res_base", fixed(0.15))) * (has(param("size"), "4K") ? 2 : 1)',
      tags: [],
    },
  ],
};

function renderPage(onModelChanged = vi.fn()) {
  const client = createTestQueryClient();
  return render(
    <QueryClientProvider client={client}>
      <ModelsPage onModelChanged={onModelChanged} />
    </QueryClientProvider>,
  );
}

describe("ModelsPage", () => {
  beforeEach(() => {
    mocks.listModelPricing.mockReset();
    mocks.getSession.mockReset();
    mocks.status.mockReset();
    mocks.setModel.mockReset();
    mocks.openExternal.mockReset();
    mocks.toastSuccess.mockReset();
    mocks.toastError.mockReset();

    mocks.listModelPricing.mockResolvedValue(SAMPLE_PRICING);
    mocks.getSession.mockResolvedValue({
      authenticated: true,
      origin: "https://oioiart.com",
      user: { id: 1, username: "arlen", displayName: "arlen", role: "user" },
    });
    mocks.status.mockResolvedValue({
      origin: "https://oioiart.com",
      account: {
        id: 1,
        oioiUserId: 1,
        newapiUserId: 1,
        newapiUsername: "arlen",
        currentGroup: "default",
        activeTokenId: 1,
        status: "active",
      },
      balance: {
        remainingUsd: 5,
        usedUsd: 0,
        totalUsd: 5,
        quotaUnits: 2500000,
        usedQuotaUnits: 0,
        quotaPerUnit: 500000,
      },
      groups: [],
    });
    mocks.setModel.mockImplementation((name: string) => Promise.resolve(name));
    mocks.openExternal.mockResolvedValue(true);
  });

  it("renders models in default /1M USD pricing without top-right toolbar buttons, and filters by vendor/search", async () => {
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText("gpt-6-sol")).toBeInTheDocument();
    expect(screen.getByText("gpt-6-astra")).toBeInTheDocument();
    expect(screen.getByText("claude-opus-4-6")).toBeInTheDocument();
    expect(screen.getByText("gpt-image-2")).toBeInTheDocument();

    // $2 / 1M by default on gpt-6-sol; top-right toolbar buttons are removed
    expect(screen.getAllByText(/\$2/).length).toBeGreaterThan(0);
    expect(
      screen.queryByRole("button", { name: "modelsPage.unit1M" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "modelsPage.unit1K" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "modelsPage.currencyUsd" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "modelsPage.currencyCny" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "modelsPage.refresh" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "modelsPage.openWebPricing" }),
    ).not.toBeInTheDocument();

    // Filter by Claude vendor
    await user.click(
      screen.getByRole("button", {
        name: "modelsPage.vendorItem(name=Claude,count=1)",
      }),
    );
    expect(screen.getByText("claude-opus-4-6")).toBeInTheDocument();
    expect(screen.queryByText("gpt-6-sol")).not.toBeInTheDocument();

    // Switch back to all vendors and search for non-existent -> reset filters
    await user.click(
      screen.getByRole("button", {
        name: "modelsPage.vendorAll(count=4)",
      }),
    );
    const searchInput = screen.getByRole("textbox", {
      name: "modelsPage.searchPlaceholder",
    });
    await user.type(searchInput, "nonexistent-model");
    expect(screen.getByText("modelsPage.emptyTitle")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "modelsPage.resetFilters" }),
    );
    expect(screen.getByText("gpt-6-sol")).toBeInTheDocument();
  });

  it("opens detail dialog with tiered breakdown and switches default model", async () => {
    const user = userEvent.setup();
    const onModelChanged = vi.fn();
    renderPage(onModelChanged);

    expect(await screen.findByText("gpt-6-astra")).toBeInTheDocument();

    // Open details on second card (gpt-6-astra)
    const detailButtons = screen.getAllByRole("button", {
      name: "modelsPage.detailsButton",
    });
    await user.click(detailButtons[1]);

    expect(
      await screen.findByText(/modelsPage\.detail\.tierStandardContext/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/modelsPage\.detail\.tierLongContext/),
    ).toBeInTheDocument();

    // Switch default model from dialog
    const setDefaultButtons = screen.getAllByRole("button", {
      name: "modelsPage.setDefaultButton",
    });
    await user.click(setDefaultButtons[setDefaultButtons.length - 1]);

    await waitFor(() => {
      expect(mocks.setModel).toHaveBeenCalledWith("gpt-6-astra");
    });
    expect(onModelChanged).toHaveBeenCalled();
  });

  it("hides incompatible banana and non-GPT image models while keeping GPT image pricing read-only", async () => {
    mocks.listModelPricing.mockResolvedValueOnce({
      ...SAMPLE_PRICING,
      models: [
        ...SAMPLE_PRICING.models,
        {
          modelName: "gemini-4-carbon",
          description: "Gemini chat model",
          icon: "Gemini.Color",
          vendorId: 1,
          quotaType: 0,
          modelRatio: 1.5,
          modelPrice: 0,
          completionRatio: 4,
          ownerBy: "",
          enableGroups: ["default"],
          supportedEndpointTypes: ["gemini", "openai"],
          billingMode: null,
          billingExpr: null,
          tags: [],
        },
        {
          modelName: "gemini-nano-banana-2.1",
          description: "Incompatible banana model",
          icon: "Gemini.Color",
          vendorId: 1,
          quotaType: 1,
          modelRatio: 0,
          modelPrice: 0.1,
          completionRatio: 0,
          ownerBy: "",
          enableGroups: ["default"],
          supportedEndpointTypes: ["gemini", "openai"],
          billingMode: null,
          billingExpr: null,
          tags: [],
        },
        {
          modelName: "gemini-3-pro-image-preview",
          description: "Incompatible Gemini image model",
          icon: "Gemini.Color",
          vendorId: 1,
          quotaType: 1,
          modelRatio: 0,
          modelPrice: 0.12,
          completionRatio: 0,
          ownerBy: "",
          enableGroups: ["default"],
          supportedEndpointTypes: ["gemini", "openai"],
          billingMode: null,
          billingExpr: null,
          tags: [],
        },
      ],
    });

    renderPage();

    expect(await screen.findByText("gemini-4-carbon")).toBeInTheDocument();
    expect(screen.getByText("gpt-image-2")).toBeInTheDocument();
    expect(
      screen.queryByText("gemini-nano-banana-2.1"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("gemini-3-pro-image-preview"),
    ).not.toBeInTheDocument();

    expect(
      screen.getByRole("button", {
        name: "modelsPage.vendorAll(count=5)",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "modelsPage.vendorItem(name=Gemini,count=1)",
      }),
    ).toBeInTheDocument();
  });
});
