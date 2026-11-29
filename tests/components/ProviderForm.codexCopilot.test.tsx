import { describe, expect, it } from "vitest";
import { codexProviderPresets } from "@/config/codexProviderPresets";

describe("Codex Copilot provider form", () => {
  it("does not offer a GitHub Copilot Codex preset", () => {
    expect(
      codexProviderPresets.find(
        (preset) => preset.providerType === "github_copilot",
      ),
    ).toBeUndefined();
  });
});
