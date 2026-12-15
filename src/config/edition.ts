export type AppEdition = "official" | "agent";

/**
 * 解析前端运行版本：`VITE_APP_EDITION=agent` 时返回 `"agent"`，其余情况一律为 `"official"`。
 */
export function resolveAppEdition(raw?: string | null): AppEdition {
  return (raw ?? "").trim().toLowerCase() === "agent" ? "agent" : "official";
}

export const APP_EDITION: AppEdition = resolveAppEdition(
  import.meta.env.VITE_APP_EDITION,
);

export const IS_AGENT_EDITION: boolean = APP_EDITION === "agent";

export const APP_DISPLAY_NAME: string = IS_AGENT_EDITION
  ? "OiOi-GPT"
  : "OiOi-Codex";

export const AGENT_DOWNLOAD_PAGE_URL =
  "https://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev/releases/oioi-gpt/index.html";

/**
 * 在代理版构建中将文案中的正式版品牌名称替换为 `OiOi-GPT`，
 * 保留小写路径或包名（如 `~/.oioi-codex`、`com.oioibot.codex`）。
 */
export function applyEditionBrand(
  text: string,
  edition: AppEdition = APP_EDITION,
): string {
  if (edition !== "agent") {
    return text;
  }
  return text.split("OiOi-Codex").join("OiOi-GPT");
}
