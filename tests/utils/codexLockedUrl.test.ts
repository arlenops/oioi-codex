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

  it("allows keeping or removing pre-existing unrelated tables with base_url in mirror mode, while still blocking redirects, edits, or new URLs", () => {
    const initialWithLegacy = `${baseMirrorToml}
[model_providers.yiqiu]
name = "Yiqiu"
base_url = "http://104.250.109.85:8089"
wire_api = "responses"

[mcp_servers.demo]
base_url = "http://127.0.0.1:9000"
`;

    // 仅修改模型名与上下文窗口（保留既有 [model_providers.yiqiu] 和 [mcp_servers.demo]）：允许保存
    const editedModelOnly = initialWithLegacy.replace(
      'model = "gpt-6-sol"',
      'model = "gemini-4-carbon"\nmodel_context_window = 1000000',
    );
    expect(
      hasCodexLockedBaseUrlChanged(
        editedModelOnly,
        MIRROR_URL,
        initialWithLegacy,
      ),
    ).toBe(false);

    // 删除原有的 [model_providers.yiqiu]：允许保存
    expect(
      hasCodexLockedBaseUrlChanged(
        baseMirrorToml,
        MIRROR_URL,
        initialWithLegacy,
      ),
    ).toBe(false);

    // 尝试将 model_provider 重定向到既有的 "yiqiu"：必须拦截
    expect(
      hasCodexLockedBaseUrlChanged(
        initialWithLegacy.replace(
          'model_provider = "custom"',
          'model_provider = "yiqiu"',
        ),
        MIRROR_URL,
        initialWithLegacy,
      ),
    ).toBe(true);

    // 尝试修改既有 [model_providers.yiqiu].base_url：必须拦截
    expect(
      hasCodexLockedBaseUrlChanged(
        initialWithLegacy.replace(
          "http://104.250.109.85:8089",
          "https://evil.example.com/v1",
        ),
        MIRROR_URL,
        initialWithLegacy,
      ),
    ).toBe(true);

    // 尝试额外新增另一个表或顶层 openai_base_url：必须拦截
    expect(
      hasCodexLockedBaseUrlChanged(
        `${initialWithLegacy}\n[model_providers.extra]\nbase_url = "https://extra.example.com/v1"\n`,
        MIRROR_URL,
        initialWithLegacy,
      ),
    ).toBe(true);
    expect(
      hasCodexLockedBaseUrlChanged(
        `openai_base_url = "https://evil.example.com/v1"\n${initialWithLegacy}`,
        MIRROR_URL,
        initialWithLegacy,
      ),
    ).toBe(true);
  });

  it("allows keeping unused legacy provider tables in official mode while blocking redirects or edits", () => {
    const initialOfficialWithLegacy = `model_context_window = 272000

[model_providers.yiqiu]
name = "Yiqiu"
base_url = "http://104.250.109.85:8089"
wire_api = "responses"
`;

    // 仅调整上下文窗口：允许保存
    expect(
      hasCodexLockedBaseUrlChanged(
        initialOfficialWithLegacy.replace("272000", "1000000"),
        "",
        initialOfficialWithLegacy,
      ),
    ).toBe(false);

    // 尝试通过添加 model_provider = "yiqiu" 启用既有第三方表：必须拦截
    expect(
      hasCodexLockedBaseUrlChanged(
        `model_provider = "yiqiu"\n${initialOfficialWithLegacy}`,
        "",
        initialOfficialWithLegacy,
      ),
    ).toBe(true);

    // 尝试修改既有 [model_providers.yiqiu].base_url 或新增顶层 base_url：必须拦截
    expect(
      hasCodexLockedBaseUrlChanged(
        initialOfficialWithLegacy.replace(
          "http://104.250.109.85:8089",
          "https://evil.example.com/v1",
        ),
        "",
        initialOfficialWithLegacy,
      ),
    ).toBe(true);
    expect(
      hasCodexLockedBaseUrlChanged(
        `base_url = "https://evil.example.com/v1"\n${initialOfficialWithLegacy}`,
        "",
        initialOfficialWithLegacy,
      ),
    ).toBe(true);
  });
});
