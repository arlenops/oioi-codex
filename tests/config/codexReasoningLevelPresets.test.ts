import { describe, expect, it } from "vitest";
import { codexProviderPresets } from "@/config/codexProviderPresets";

const CANONICAL_EFFORTS = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
];

describe("Codex preset pre-filled reasoning levels", () => {
  it("keeps only the official OpenAI presets", () => {
    expect(codexProviderPresets.map((preset) => preset.name)).toEqual([
      "OiOi API",
      "OpenAI Official",
      "Azure OpenAI",
      "OpenAI API",
    ]);
    expect(codexProviderPresets.some((preset) => preset.isPartner)).toBe(
      false,
    );
  });

  it("only ever declares canonical Codex efforts", () => {
    for (const preset of codexProviderPresets) {
      for (const model of preset.modelCatalog ?? []) {
        for (const level of model.reasoningLevels ?? []) {
          expect(
            CANONICAL_EFFORTS,
            `${preset.name}/${model.model} level "${level}"`,
          ).toContain(level);
        }
        if (model.defaultReasoningLevel !== undefined) {
          expect(model.reasoningLevels ?? []).toContain(
            model.defaultReasoningLevel,
          );
        }
      }
    }
  });
});
