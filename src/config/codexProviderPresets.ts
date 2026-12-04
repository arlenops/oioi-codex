/**
 * Codex 预设供应商。OiOi-Codex 只保留官方 OpenAI 与通用自定义入口
 * （自定义配置由预设选择器单独提供，不在这张表里）。
 */
import { ProviderCategory } from "../types";
import {
  OIOI_API_KEY_LINK_LABEL,
  OIOI_API_KEY_URL,
  OIOI_BASE_URL,
  OIOI_DEFAULT_MODEL,
  OIOI_MODEL_CATALOG,
  OIOI_PRESET_NAME,
  OIOI_SITE_URL,
} from "./oioiPreset";
import type {
  CodexApiFormat,
  CodexCatalogModel,
  CodexChatReasoning,
  PromptCacheRoutingMode,
} from "../types";
import type { PresetTheme } from "./claudeProviderPresets";
import type { PresetFamilyFields } from "./presetFamilies";

export interface CodexProviderPreset extends PresetFamilyFields {
  name: string;
  nameKey?: string;
  websiteUrl: string;
  apiKeyUrl?: string;
  /** 覆盖「获取 API Key」链接的文案 */
  apiKeyLinkLabel?: string;
  /** 添加供应商时排在列表最前 */
  pinToTop?: boolean;
  auth: Record<string, any>;
  config: string;
  isOfficial?: boolean;
  isPartner?: boolean;
  primePartner?: boolean;
  partnerPromotionKey?: string;
  category?: ProviderCategory;
  isCustomTemplate?: boolean;
  endpointCandidates?: string[];
  theme?: PresetTheme;
  icon?: string;
  iconColor?: string;
  apiFormat?: CodexApiFormat;
  providerType?: "codex_oauth" | "xai_oauth" | "github_copilot";
  requiresOAuth?: boolean;
  modelCatalog?: CodexCatalogModel[];
  codexChatReasoning?: CodexChatReasoning;
  promptCacheRouting?: PromptCacheRoutingMode;
  hidden?: boolean;
}

/**
 * 生成第三方供应商的 auth.json
 */
export function generateThirdPartyAuth(apiKey: string): Record<string, any> {
  return {
    OPENAI_API_KEY: apiKey || "",
  };
}

/**
 * 生成第三方供应商的 config.toml
 */
export function generateThirdPartyConfig(
  providerName: string,
  baseUrl: string,
  modelName = "gpt-5.6-sol",
  options?: {
    // 托管 OAuth 预设（requiresOAuth 卡）必须传 false：这类卡无静态 key，
    // requires_openai_auth = true 会被后端 keyless 安全闸拒绝切换
    // （provider.codex.config.official_auth_fallback）。
    requiresOpenAiAuth?: boolean;
  },
): string {
  const tomlString = (value: string) => JSON.stringify(value);
  const requiresOpenAiAuth = options?.requiresOpenAiAuth ?? true;

  return `model_provider = "custom"
model = ${tomlString(modelName)}
model_reasoning_effort = "high"

[model_providers.custom]
name = ${tomlString(providerName)}
base_url = ${tomlString(baseUrl)}
wire_api = "responses"
requires_openai_auth = ${requiresOpenAiAuth}`;
}

export const codexProviderPresets: CodexProviderPreset[] = [
  {
    name: OIOI_PRESET_NAME,
    websiteUrl: OIOI_SITE_URL,
    apiKeyUrl: OIOI_API_KEY_URL,
    apiKeyLinkLabel: OIOI_API_KEY_LINK_LABEL,
    pinToTop: true,
    category: "third_party",
    auth: generateThirdPartyAuth(""),
    config: generateThirdPartyConfig(
      OIOI_PRESET_NAME,
      OIOI_BASE_URL,
      OIOI_DEFAULT_MODEL,
    ),
    endpointCandidates: [OIOI_BASE_URL],
    modelCatalog: OIOI_MODEL_CATALOG,
    icon: "newapi",
    iconColor: "#4C6FFF",
  },
  {
    name: "OpenAI Official",
    websiteUrl: "https://chatgpt.com/codex",
    isOfficial: true,
    category: "official",
    providerType: "codex_oauth",
    auth: {},
    config: ``,
    theme: {
      icon: "codex",
      backgroundColor: "#1F2937",
      textColor: "#FFFFFF",
    },
    icon: "openai",
    iconColor: "#00A67E",
  },
  {
    name: "Azure OpenAI",
    websiteUrl:
      "https://learn.microsoft.com/en-us/azure/ai-foundry/openai/how-to/codex",
    category: "third_party",
    isOfficial: true,
    auth: generateThirdPartyAuth(""),
    config: `model_provider = "custom"
model = "gpt-5.6-sol"
model_reasoning_effort = "high"

[model_providers.custom]
name = "Azure OpenAI"
base_url = "https://YOUR_RESOURCE_NAME.openai.azure.com/openai"
env_key = "OPENAI_API_KEY"
query_params = { "api-version" = "2025-04-01-preview" }
wire_api = "responses"
requires_openai_auth = true`,
    endpointCandidates: ["https://YOUR_RESOURCE_NAME.openai.azure.com/openai"],
    theme: {
      icon: "codex",
      backgroundColor: "#0078D4",
      textColor: "#FFFFFF",
    },
    icon: "azure",
    iconColor: "#0078D4",
  },
  {
    // OpenAI 平台 API Key 直连（按量计费，和上面的 ChatGPT 登录卡是两套额度）。
    name: "OpenAI API",
    websiteUrl: "https://platform.openai.com",
    apiKeyUrl: "https://platform.openai.com/api-keys",
    auth: generateThirdPartyAuth(""),
    config: generateThirdPartyConfig(
      "openai",
      "https://api.openai.com/v1",
      "gpt-6.1-sol",
    ),
    endpointCandidates: ["https://api.openai.com/v1"],
    category: "cn_official",
    icon: "openai",
    iconColor: "#00A67E",
  },
];
