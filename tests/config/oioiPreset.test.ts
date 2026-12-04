import { describe, expect, it } from "vitest";
import { codexProviderPresets } from "@/config/codexProviderPresets";
import {
  OIOI_API_KEY_URL,
  OIOI_BASE_URL,
  OIOI_DEFAULT_MODEL,
  OIOI_MODELS,
  OIOI_PRESET_NAME,
  OIOI_USAGE_SCRIPT_CODE,
  oioiUsageScript,
} from "@/config/oioiPreset";

describe("OiOi Codex preset", () => {
  const preset = codexProviderPresets.find(
    (item) => item.name === OIOI_PRESET_NAME,
  );

  it("is pinned first and only asks for a key", () => {
    expect(codexProviderPresets[0]?.name).toBe(OIOI_PRESET_NAME);
    expect(preset?.pinToTop).toBe(true);
    expect(preset?.websiteUrl).toBe("https://api.oioibot.com");
    expect(preset?.apiKeyUrl).toBe(OIOI_API_KEY_URL);
    expect(preset?.apiKeyLinkLabel).toBe("获取 Key / 充值");
    expect(preset?.config).toContain('name = "OiOi Codex"');
    expect(preset?.config).toContain(`base_url = "${OIOI_BASE_URL}"`);
    expect(preset?.config).toContain('wire_api = "responses"');
    expect(preset?.config).toContain(`model = "${OIOI_DEFAULT_MODEL}"`);
    expect(preset?.config).not.toContain("experimental_bearer_token");
    expect(preset?.auth).toEqual({ OPENAI_API_KEY: "" });
  });

  it("lists the confirmed model catalog with gpt-6-sol as the default", () => {
    expect(preset?.modelCatalog?.map((row) => row.model)).toEqual([
      ...OIOI_MODELS,
    ]);
    expect(preset?.config).toContain("gpt-6-sol");
  });

  it("queries balance with the API key on the OpenAI billing endpoints", () => {
    const script = oioiUsageScript();
    expect(script.enabled).toBe(true);
    expect(script.templateType).toBe("general");
    expect(script.accessToken).toBeUndefined();
    expect(script.userId).toBeUndefined();
    expect(OIOI_USAGE_SCRIPT_CODE).toContain(
      "{{baseUrl}}/dashboard/billing/subscription",
    );
    expect(OIOI_USAGE_SCRIPT_CODE).toContain(
      "{{baseUrl}}/dashboard/billing/usage",
    );
    expect(OIOI_USAGE_SCRIPT_CODE).toContain("Bearer {{apiKey}}");
    expect(script.code).toContain("remaining");
  });
});
