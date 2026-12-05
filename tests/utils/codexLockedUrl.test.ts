import { describe, expect, it } from "vitest";
import { hasCodexLockedBaseUrlChanged } from "@/utils/codexConfigUtils";

const MIRROR_URL = "https://api.oioibot.com/v1";

const baseMirrorToml = `model_provider = "custom"
model = "gpt-6-sol"
model_reasoning_effort = "high"

[model_providers.custom]
name = "OiOi Codex"
base_url = "https://api.oioibot.com/v1"
wire_api = "responses"
requires_openai_auth = true
`;

describe("hasCodexLockedBaseUrlChanged", () => {
  it("allows editing context window, auto compact, model, and agents while keeping base_url", () => {
    const updated = `model_context_window = 1000000
model_auto_compact_token_limit = 900000
model_provider = "custom"
model = "claude-opus-4-6"
model_reasoning_effort = "xhigh"

[agents]
max_threads = 4
default_subagent_model = "gpt-5.4"

[model_providers.custom]
name = "OpenAI"
base_url = "https://api.oioibot.com/v1"
wire_api = "responses"
requires_openai_auth = true
`;
    expect(hasCodexLockedBaseUrlChanged(updated, MIRROR_URL)).toBe(false);
  });

  it("treats trailing slash differences on locked URLs as unchanged", () => {
    const withTrailingSlash = baseMirrorToml.replace(
      "https://api.oioibot.com/v1",
      "https://api.oioibot.com/v1/",
    );
    expect(hasCodexLockedBaseUrlChanged(withTrailingSlash, MIRROR_URL)).toBe(
      false,
    );
  });

  it("detects modifying base_url, deleting base_url, adding extra base_url, openai_base_url, or redirecting model_provider", () => {
    expect(
      hasCodexLockedBaseUrlChanged(
        baseMirrorToml.replace(
          "https://api.oioibot.com/v1",
          "https://evil.example.com/v1",
        ),
        MIRROR_URL,
      ),
    ).toBe(true);

    expect(
      hasCodexLockedBaseUrlChanged(
        baseMirrorToml.replace('base_url = "https://api.oioibot.com/v1"\n', ""),
        MIRROR_URL,
      ),
    ).toBe(true);

    expect(
      hasCodexLockedBaseUrlChanged(
        `${baseMirrorToml}\n[model_providers.other]\nbase_url = "https://other.example.com/v1"\n`,
        MIRROR_URL,
      ),
    ).toBe(true);

    expect(
      hasCodexLockedBaseUrlChanged(
        `openai_base_url = "https://evil.example.com/v1"\n${baseMirrorToml}`,
        MIRROR_URL,
      ),
    ).toBe(true);

    expect(
      hasCodexLockedBaseUrlChanged(
        baseMirrorToml.replace(
          'model_provider = "custom"',
          'model_provider = "other"',
        ) + '\n[model_providers.other]\nname = "Other"\n',
        MIRROR_URL,
      ),
    ).toBe(true);
  });

  it("allows context window settings in official mode without URLs, and blocks adding base_url or openai_base_url", () => {
    expect(
      hasCodexLockedBaseUrlChanged(
        "model_context_window = 1000000\nmodel_auto_compact_token_limit = 900000\n",
        "",
      ),
    ).toBe(false);

    expect(
      hasCodexLockedBaseUrlChanged(
        'model_context_window = 1000000\nbase_url = "https://proxy.example.com/v1"\n',
        "",
      ),
    ).toBe(true);

    expect(
      hasCodexLockedBaseUrlChanged(
        '[model_providers.custom]\nopenai_base_url = "https://proxy.example.com/v1"\n',
        "",
      ),
    ).toBe(true);
  });
});
