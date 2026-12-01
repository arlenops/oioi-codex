import { describe, expect, it } from "vitest";
import type { TFunction } from "i18next";
import {
  OIOI_MANAGED_PROVIDER_ID,
  resolveCodexModeDisplay,
} from "@/components/providers/codexModeDisplay";
import { CODEX_OFFICIAL_PROVIDER_ID } from "@/utils/providerCapabilities";

const t = ((key: string) => {
  const dict: Record<string, string> = {
    "codexMode.mirrorName": "Codex镜像版",
    "codexMode.mirrorDesc":
      "通过中转算力进行Codex客户端驱动，额外支持第三方模型（例如Claude/Gemini等）",
    "codexMode.officialName": "Codex官方版",
    "codexMode.officialDesc":
      "使用官网会员账号登录使用，需要充值Plus/Pro等会员及需要额外魔法网络环境",
  };
  return dict[key] ?? key;
}) as unknown as TFunction;

describe("resolveCodexModeDisplay", () => {
  it("maps oioi-managed default name to Codex镜像版 and its description", () => {
    const result = resolveCodexModeDisplay(
      { id: OIOI_MANAGED_PROVIDER_ID, name: "OiOi API" },
      t,
    );
    expect(result.kind).toBe("mirror");
    expect(result.displayName).toBe("Codex镜像版");
    expect(result.defaultDescription).toContain("第三方模型");
  });

  it("maps codex-official default name to Codex官方版 and its description", () => {
    const result = resolveCodexModeDisplay(
      { id: CODEX_OFFICIAL_PROVIDER_ID, name: "OpenAI Official" },
      t,
    );
    expect(result.kind).toBe("official");
    expect(result.displayName).toBe("Codex官方版");
    expect(result.defaultDescription).toContain("Plus/Pro");
  });

  it("preserves user-customized names on mirror, official, and custom providers", () => {
    expect(
      resolveCodexModeDisplay(
        { id: OIOI_MANAGED_PROVIDER_ID, name: "我的中转" },
        t,
      ).displayName,
    ).toBe("我的中转");
    expect(
      resolveCodexModeDisplay(
        { id: CODEX_OFFICIAL_PROVIDER_ID, name: "工作官方号" },
        t,
      ).displayName,
    ).toBe("工作官方号");
    const custom = resolveCodexModeDisplay(
      { id: "custom-node", name: "Custom Node" },
      t,
    );
    expect(custom.kind).toBe("custom");
    expect(custom.displayName).toBe("Custom Node");
    expect(custom.defaultDescription).toBeUndefined();
  });
});
