import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useForm } from "react-hook-form";
import { describe, expect, it, vi } from "vitest";
import { BasicFormFields } from "@/components/providers/forms/BasicFormFields";
import { CodexConfigSection } from "@/components/providers/forms/CodexConfigSections";
import { EndpointField } from "@/components/providers/forms/shared/EndpointField";
import { Form } from "@/components/ui/form";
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
});
