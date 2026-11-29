import { describe, expect, it } from "vitest";
import {
  codexProviderPresets,
  generateThirdPartyConfig,
} from "./codexProviderPresets";

describe("codexProviderPresets managed OAuth snapshots", () => {
  // 托管 OAuth 卡无静态 key：requires_openai_auth = true 会被后端 keyless
  // 安全闸拒绝切换（provider.codex.config.official_auth_fallback）。后端
  // 写入层对存量卡会强制归一为 false，预设从源头就不能再带 true。
  it("does not ship managed OAuth presets", () => {
    expect(
      codexProviderPresets.filter((preset) => preset.requiresOAuth),
    ).toEqual([]);
    expect(
      codexProviderPresets.some((preset) => preset.isPartner),
    ).toBe(false);
  });

  it("key-based third-party template keeps the fallback flag by default", () => {
    expect(
      generateThirdPartyConfig("acme", "https://api.acme.dev/v1", "m1"),
    ).toContain("requires_openai_auth = true");
  });

  it("keeps the official OpenAI presets and drops partner catalogs", () => {
    expect(codexProviderPresets.map((preset) => preset.name)).toEqual([
      "OiOi API",
      "OpenAI Official",
      "Azure OpenAI",
      "OpenAI API",
    ]);
    expect(
      codexProviderPresets.find((preset) => preset.name === "OpenAI API")
        ?.config,
    ).toContain('base_url = "https://api.openai.com/v1"');
  });
});
