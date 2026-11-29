import { describe, expect, it } from "vitest";

import { codexProviderPresets } from "./codexProviderPresets";

describe("Zhipu Codex presets", () => {
  it("does not ship third-party Zhipu catalogs", () => {
    expect(
      codexProviderPresets.find((preset) => preset.name.startsWith("Zhipu")),
    ).toBeUndefined();
  });
});
