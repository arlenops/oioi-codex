import type { TFunction } from "i18next";
import type { Provider } from "@/types";
import { CODEX_OFFICIAL_PROVIDER_ID } from "@/utils/providerCapabilities";

export const OIOI_MANAGED_PROVIDER_ID = "oioi-managed";

export type CodexModeKind = "mirror" | "official" | "custom";

export interface CodexModeDisplay {
  kind: CodexModeKind;
  displayName: string;
  defaultDescription?: string;
}

const DEFAULT_MIRROR_NAMES = new Set([
  "OiOi API",
  "Codex镜像版",
  "Codex Mirror",
]);

const DEFAULT_OFFICIAL_NAMES = new Set([
  "OpenAI Official",
  "Codex官方版",
  "Codex Official",
]);

export function resolveCodexModeDisplay(
  provider: Pick<Provider, "id" | "name">,
  t: TFunction,
): CodexModeDisplay {
  if (provider.id === OIOI_MANAGED_PROVIDER_ID) {
    const trimmed = provider.name.trim();
    return {
      kind: "mirror",
      displayName:
        !trimmed || DEFAULT_MIRROR_NAMES.has(trimmed)
          ? t("codexMode.mirrorName")
          : provider.name,
      defaultDescription: t("codexMode.mirrorDesc"),
    };
  }

  if (provider.id === CODEX_OFFICIAL_PROVIDER_ID) {
    const trimmed = provider.name.trim();
    return {
      kind: "official",
      displayName:
        !trimmed || DEFAULT_OFFICIAL_NAMES.has(trimmed)
          ? t("codexMode.officialName")
          : provider.name,
      defaultDescription: t("codexMode.officialDesc"),
    };
  }

  return {
    kind: "custom",
    displayName: provider.name,
  };
}

export function isFixedCodexModeProvider(
  provider: Pick<Provider, "id">,
): boolean {
  return (
    provider.id === OIOI_MANAGED_PROVIDER_ID ||
    provider.id === CODEX_OFFICIAL_PROVIDER_ID
  );
}

export function filterAndOrderFixedCodexModes(
  providers: Provider[],
): Provider[] {
  const rank = (id: string) =>
    id === OIOI_MANAGED_PROVIDER_ID
      ? 0
      : id === CODEX_OFFICIAL_PROVIDER_ID
        ? 1
        : 2;
  return providers
    .filter((provider) => isFixedCodexModeProvider(provider))
    .sort((a, b) => rank(a.id) - rank(b.id));
}

export function CodexModeIcon({ kind }: { kind: "mirror" | "official" }) {
  if (kind === "mirror") {
    return (
      <div
        aria-hidden="true"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-black/[0.06] bg-gradient-to-br from-sky-400/20 via-indigo-400/20 to-fuchsia-400/20 dark:border-white/10"
      >
        <svg
          className="h-5 w-5 text-[#0d0d0d] dark:text-white"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.9}
        >
          <circle cx="12" cy="12" r="8" />
          <path d="M12 7v10M7 12h10" strokeLinecap="round" />
        </svg>
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
    >
      <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
        <path d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729z" />
      </svg>
    </div>
  );
}
