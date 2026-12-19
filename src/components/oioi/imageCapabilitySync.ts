import { mcpApi } from "@/lib/api/mcp";
import { skillsApi, type BuiltinSkillInfo } from "@/lib/api/skills";
import { OIOI_MANAGED_PROVIDER_ID } from "@/components/providers/codexModeDisplay";
import type { Provider } from "@/types";
import { CODEX_OFFICIAL_PROVIDER_ID } from "@/utils/providerCapabilities";

export const BUILTIN_IMAGE_SKILL_ID = "builtin:chatgpt-image";
export const BUILTIN_IMAGE_MCP_ID = "oioi_image";
export const IMAGE_CAPABILITY_CHANGED_EVENT = "oioi:image-capability-changed";

export function isImageCapabilityActive(
  info: BuiltinSkillInfo | null | undefined,
): boolean {
  return Boolean(
    (info?.installed && info?.enabledInCodex) || info?.mcpEnabledInCodex,
  );
}

export async function fetchBuiltinImageSkill(): Promise<BuiltinSkillInfo | null> {
  if (typeof skillsApi?.getBuiltin !== "function") {
    return null;
  }
  const items = await skillsApi.getBuiltin();
  return items.find((item) => item.id === BUILTIN_IMAGE_SKILL_ID) ?? null;
}

export function dispatchImageCapabilityChanged(
  info: BuiltinSkillInfo | null,
): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<BuiltinSkillInfo | null>(IMAGE_CAPABILITY_CHANGED_EVENT, {
      detail: info,
    }),
  );
}

export async function setCodexImageCapability(
  enabled: boolean,
  options?: { prevInfo?: BuiltinSkillInfo | null; force?: boolean },
): Promise<BuiltinSkillInfo | null> {
  const info =
    options?.prevInfo !== undefined
      ? options.prevInfo
      : await fetchBuiltinImageSkill().catch(() => null);

  if (enabled) {
    if (
      !options?.force &&
      info?.installed &&
      info.enabledInCodex &&
      info.mcpEnabledInCodex
    ) {
      return info;
    }
    if (
      info?.installed &&
      info.installedId &&
      info.installedId !== BUILTIN_IMAGE_SKILL_ID
    ) {
      await skillsApi.toggleApp(info.installedId, "codex", true);
    } else {
      await skillsApi.installBuiltin(BUILTIN_IMAGE_SKILL_ID, "codex");
    }
  } else {
    if (!options?.force && !isImageCapabilityActive(info)) {
      return info;
    }
    if (info?.installed && info.installedId) {
      await skillsApi.toggleApp(info.installedId, "codex", false);
    } else if (info?.mcpEnabledInCodex) {
      await mcpApi.toggleApp(BUILTIN_IMAGE_MCP_ID, "codex", false);
    }
  }

  const latest = await fetchBuiltinImageSkill().catch(() => null);
  dispatchImageCapabilityChanged(latest);
  return latest;
}

export async function syncCodexImageCapabilityForProvider(
  provider: Pick<Provider, "id" | "category">,
): Promise<BuiltinSkillInfo | null> {
  if (
    provider.id === CODEX_OFFICIAL_PROVIDER_ID ||
    provider.category === "official"
  ) {
    return setCodexImageCapability(false);
  }
  if (provider.id === OIOI_MANAGED_PROVIDER_ID) {
    return setCodexImageCapability(true);
  }
  return null;
}
