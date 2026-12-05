import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useForm } from "react-hook-form";
import { describe, expect, it, vi } from "vitest";
import { BasicFormFields } from "@/components/providers/forms/BasicFormFields";
import CodexConfigEditor from "@/components/providers/forms/CodexConfigEditor";
import { CodexConfigSection } from "@/components/providers/forms/CodexConfigSections";
import { CodexFormFields } from "@/components/providers/forms/CodexFormFields";
import { EndpointField } from "@/components/providers/forms/shared/EndpointField";
import { Form } from "@/components/ui/form";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { ProviderFormData } from "@/lib/schemas/provider";

vi.mock("@/components/ProviderIconBox", () => ({
  ProviderIconBox: () => <div data-testid="provider-icon" />,
}));

vi.mock("@/components/IconPicker", () => ({
  IconPicker: () => <div data-testid="icon-picker" />,
}));

vi.mock("@/components/JsonEditor", () => ({
  default: ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (value: string) => void;
  }) => (
    <textarea
      aria-label="toml-editor"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}));

describe("Codex locked URL fields", () => {
  it("disables EndpointField input and hides manage/speed-test button when disabled", () => {
    const onManageClick = vi.fn();
    function EndpointHarness() {
      const form = useForm();
      return (
        <Form {...form}>
          <EndpointField
            id="codexBaseUrl"
            label="codexConfig.apiUrlLabel"
            value="https://api.oioibot.com/v1"
            onChange={vi.fn()}
            placeholder="https://example.com/v1"
            disabled={true}
            showManageButton={true}
            onManageClick={onManageClick}
            hint="providerForm.endpointLockedHint"
          />
        </Form>
      );
    }
    render(<EndpointHarness />);

    expect(screen.getByLabelText("codexConfig.apiUrlLabel")).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "providerForm.manageAndTest" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("providerForm.endpointLockedHint"),
    ).toBeInTheDocument();
  });

  it("locks websiteUrl while keeping name and notes editable in BasicFormFields", () => {
    function Harness() {
      const form = useForm<ProviderFormData>({
        defaultValues: {
          name: "OiOi Codex",
          notes: "mirror",
          websiteUrl: "https://api.oioibot.com",
          settingsConfig: "{}",
          icon: "",
          iconColor: "",
        },
      });
      return (
        <Form {...form}>
          <BasicFormFields form={form} lockWebsiteUrl={true} />
        </Form>
      );
    }

    render(<Harness />);

    expect(screen.getByLabelText("provider.name")).toBeEnabled();
    expect(screen.getByLabelText("provider.notes")).toBeEnabled();
    expect(screen.getByLabelText("provider.websiteUrl")).toBeDisabled();
    expect(screen.getByText("providerForm.urlLockedHint")).toBeInTheDocument();
  });

  it("shows locked base_url hint and allows toggling 1M context window in CodexConfigSection", async () => {
    const user = userEvent.setup();
    const initialToml = `model_provider = "custom"\n\n[model_providers.custom]\nbase_url = "https://api.oioibot.com/v1"\n`;
    let latestToml = initialToml;

    function ConfigHarness() {
      const [val, setVal] = useState(initialToml);
      return (
        <CodexConfigSection
          value={val}
          onChange={(next) => {
            latestToml = next;
            setVal(next);
          }}
          lockBaseUrl={true}
        />
      );
    }

    render(<ConfigHarness />);

    expect(
      screen.getByText("codexConfig.baseUrlLockedHint"),
    ).toBeInTheDocument();

    const checkbox = screen.getByRole("checkbox", {
      name: "codexConfig.contextWindow1M",
    });
    await user.click(checkbox);

    expect(latestToml).toContain("model_context_window = 1000000");
    expect(latestToml).toContain("model_auto_compact_token_limit = 900000");
    expect(latestToml).toContain('base_url = "https://api.oioibot.com/v1"');
  });

  it("hides auth.json section while keeping config.toml and 1M context window in CodexConfigEditor", () => {
    render(
      <CodexConfigEditor
        authValue='{"OPENAI_API_KEY": "sk-secret"}'
        configValue={'model_provider = "custom"\n'}
        lockBaseUrl={true}
        hideAuthSection={true}
        onAuthChange={vi.fn()}
        onConfigChange={vi.fn()}
        authError=""
        configError=""
      />,
    );

    expect(screen.queryByText("codexConfig.authJson")).not.toBeInTheDocument();
    expect(screen.getByText("codexConfig.configToml")).toBeInTheDocument();
    expect(
      screen.getByText("codexConfig.baseUrlLockedHint"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: "codexConfig.contextWindow1M" }),
    ).toBeInTheDocument();
  });

  it("hides API Key and API Request URL fields while keeping model catalog and fetch models in CodexFormFields", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    function FieldsHarness() {
      const form = useForm<ProviderFormData>();
      return (
        <QueryClientProvider client={queryClient}>
          <TooltipProvider>
            <Form {...form}>
              <CodexFormFields
                providerId="oioi-managed"
                codexApiKey="sk-secret-key"
                onApiKeyChange={vi.fn()}
                category="third_party"
                shouldShowApiKeyLink={false}
                websiteUrl="https://api.oioibot.com"
                shouldShowSpeedTest={true}
                lockBaseUrl={true}
                hideConnectionFields={true}
                codexBaseUrl="https://api.oioibot.com/v1"
                onBaseUrlChange={vi.fn()}
                isFullUrl={false}
                onFullUrlChange={vi.fn()}
                isEndpointModalOpen={false}
                onEndpointModalToggle={vi.fn()}
                autoSelect={true}
                onAutoSelectChange={vi.fn()}
                codexModel="gpt-6-sol"
                onModelChange={vi.fn()}
                apiFormat="openai_responses"
                onApiFormatChange={vi.fn()}
                anthropicAuthField="ANTHROPIC_AUTH_TOKEN"
                onAnthropicAuthFieldChange={vi.fn()}
                impersonateClaudeCode={false}
                onImpersonateClaudeCodeChange={vi.fn()}
                maxOutputTokens=""
                onMaxOutputTokensChange={vi.fn()}
                promptCacheRouting="auto"
                onPromptCacheRoutingChange={vi.fn()}
                catalogModels={[{ model: "gpt-6-sol", displayName: "GPT-6" }]}
                onCatalogModelsChange={vi.fn()}
                speedTestEndpoints={[]}
                customUserAgent=""
                onCustomUserAgentChange={vi.fn()}
                localProxyHeadersOverride=""
                onLocalProxyHeadersOverrideChange={vi.fn()}
                localProxyBodyOverride=""
                onLocalProxyBodyOverrideChange={vi.fn()}
              />
            </Form>
          </TooltipProvider>
        </QueryClientProvider>
      );
    }

    render(<FieldsHarness />);

    expect(screen.queryByLabelText(/API Key/)).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("codexConfig.apiUrlLabel"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("模型列表")).toBeInTheDocument();
    expect(screen.getByText("上下文窗口")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "providerForm.fetchModels" }),
    ).toBeInTheDocument();
  });
});
