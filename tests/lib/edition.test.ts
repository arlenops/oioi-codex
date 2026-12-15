import { describe, expect, it } from "vitest";
import { applyEditionBrand, resolveAppEdition } from "@/config/edition";

describe("edition config", () => {
  it("resolves edition flag strictly and falls back to official", () => {
    expect(resolveAppEdition(undefined)).toBe("official");
    expect(resolveAppEdition(null)).toBe("official");
    expect(resolveAppEdition("")).toBe("official");
    expect(resolveAppEdition("official")).toBe("official");
    expect(resolveAppEdition("unknown")).toBe("official");
    expect(resolveAppEdition("agent")).toBe("agent");
    expect(resolveAppEdition(" AGENT ")).toBe("agent");
  });

  it("replaces display brand in agent edition while preserving config paths", () => {
    const sample =
      "OiOi-Codex 正在写入 ~/.oioi-codex/oioi-codex.db，欢迎使用 OiOi-Codex";

    expect(applyEditionBrand(sample, "official")).toBe(sample);
    expect(applyEditionBrand(sample, "agent")).toBe(
      "OiOi-GPT 正在写入 ~/.oioi-codex/oioi-codex.db，欢迎使用 OiOi-GPT",
    );
  });
});
