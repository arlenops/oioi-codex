import { useState, type ComponentProps, type PropsWithChildren } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestQueryClient } from "../utils/testQueryClient";
import type { CodexCatalogModel } from "@/types";

const fetchModelsDevMock = vi.hoisted(() => vi.fn(async () => ({})));

vi.mock("@/lib/modelsDev", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/modelsDev")>();
  return {
    ...actual,
    fetchModelsDev: fetchModelsDevMock,
    modelsDevQueryOptions: {
      queryKey: ["models-dev-catalog"],
      queryFn: fetchModelsDevMock,
      staleTime: Infinity,
    },
  };
});

import { CodexFormFields } from "@/components/providers/forms/CodexFormFields";
import { Form } from "@/components/ui/form";

type CodexFormFieldsProps = ComponentProps<typeof CodexFormFields>;

const FormShell = ({ children }: PropsWithChildren) => {
  const form = useForm();
  return <Form {...form}>{children}</Form>;
};

function Harness({
  initialCatalog,
  onCatalogModelsChange,
}: {
  initialCatalog: CodexCatalogModel[];
  onCatalogModelsChange: (models: CodexCatalogModel[]) => void;
}) {
  const [catalog, setCatalog] = useState<CodexCatalogModel[]>(initialCatalog);
  const props: CodexFormFieldsProps = {
    codexApiKey: "sk-test",
    onApiKeyChange: vi.fn(),
    category: "third_party",
    shouldShowApiKeyLink: false,
    websiteUrl: "",
    codexBaseUrl: "https://api.example.com",
    onBaseUrlChange: vi.fn(),
    isFullUrl: false,
    onFullUrlChange: vi.fn(),
    isEndpointModalOpen: false,
    onEndpointModalToggle: vi.fn(),
    autoSelect: false,
    onAutoSelectChange: vi.fn(),
    codexModel: "gpt-6.3-astra",
    onModelChange: vi.fn(),
    apiFormat: "openai_responses",
    onApiFormatChange: vi.fn(),
    anthropicAuthField: "ANTHROPIC_AUTH_TOKEN",
    onAnthropicAuthFieldChange: vi.fn(),
    impersonateClaudeCode: false,
    onImpersonateClaudeCodeChange: vi.fn(),
    maxOutputTokens: "",
    onMaxOutputTokensChange: vi.fn(),
    promptCacheRouting: "auto",
    onPromptCacheRoutingChange: vi.fn(),
    speedTestEndpoints: [],
    customUserAgent: "",
    onCustomUserAgentChange: vi.fn(),
    localProxyHeadersOverride: "",
    onLocalProxyHeadersOverrideChange: vi.fn(),
    localProxyBodyOverride: "",
    onLocalProxyBodyOverrideChange: vi.fn(),
    shouldShowSpeedTest: false,
    catalogModels: catalog,
    onCatalogModelsChange: (next) => {
      setCatalog(next);
      onCatalogModelsChange(next);
    },
  };
  const client = useState(() => createTestQueryClient())[0];
  return (
    <QueryClientProvider client={client}>
      <FormShell>
        <CodexFormFields {...props} />
      </FormShell>
    </QueryClientProvider>
  );
}

describe("CodexFormFields ultra reasoning defaults", () => {
  beforeEach(() => {
    fetchModelsDevMock.mockReset().mockResolvedValue({});
  });

  it("fills default levels including ultra on blur when a Codex model has no metadata", async () => {
    const onCatalogModelsChange = vi.fn();
    render(
      <Harness
        initialCatalog={[{ model: "", displayName: "" }]}
        onCatalogModelsChange={onCatalogModelsChange}
      />,
    );

    const modelInput = screen.getByLabelText("实际请求模型");
    fireEvent.change(modelInput, { target: { value: "gpt-6.3-astra" } });
    fireEvent.blur(modelInput);

    await waitFor(() =>
      expect(onCatalogModelsChange).toHaveBeenCalledWith([
        expect.objectContaining({
          model: "gpt-6.3-astra",
          reasoningLevels: ["low", "medium", "high", "xhigh", "max", "ultra"],
        }),
      ]),
    );
  });

  it("does not overwrite manual levels when the user removed ultra", async () => {
    const onCatalogModelsChange = vi.fn();
    render(
      <Harness
        initialCatalog={[
          {
            model: "gpt-6.3-astra",
            displayName: "gpt-6.3-astra",
            reasoningLevels: ["low", "high"],
          },
        ]}
        onCatalogModelsChange={onCatalogModelsChange}
      />,
    );

    const modelInput = screen.getByLabelText("实际请求模型");
    fireEvent.blur(modelInput);
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(onCatalogModelsChange).not.toHaveBeenCalled();
  });

  it("does not force ultra onto non-Codex models on blur", async () => {
    const onCatalogModelsChange = vi.fn();
    render(
      <Harness
        initialCatalog={[{ model: "", displayName: "" }]}
        onCatalogModelsChange={onCatalogModelsChange}
      />,
    );

    const modelInput = screen.getByLabelText("实际请求模型");
    fireEvent.change(modelInput, { target: { value: "claude-opus-5-5" } });
    fireEvent.blur(modelInput);
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(fetchModelsDevMock).not.toHaveBeenCalled();
    expect(onCatalogModelsChange).toHaveBeenCalled();
    const latest = onCatalogModelsChange.mock.calls.at(-1)?.[0]?.[0];
    expect(latest.reasoningLevels).toBeUndefined();
  });
});
