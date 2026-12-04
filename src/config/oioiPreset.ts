/**
 * OiOi 中转（new-api）的 Codex 预设常量。
 *
 * 余额查询走 OpenAI 兼容的 billing 接口，鉴权是令牌本身（new-api
 * `router/dashboard.go` 的 `TokenAuth`），不需要控制台 access token 和 user id。
 * `hard_limit_usd` 是剩余+已用（无限额度时为 1e8 哨兵），`total_usage` 是已用的百分之一美元。
 */
import {
  createUsageScript,
  type CodexCatalogModel,
  type UsageScript,
} from "@/types";

export const OIOI_PRESET_NAME = "OiOi Codex";
export const OIOI_BASE_URL = "https://api.oioibot.com/v1";
export const OIOI_SITE_URL = "https://api.oioibot.com";
export const OIOI_API_KEY_URL = "https://api.oioibot.com/console/token";
export const OIOI_API_KEY_LINK_LABEL = "获取 Key / 充值";
/** 用户指定的默认模型：给出的列表里的 Sol 档，比更新的 6.2 更适合作为第一次写入的模型。 */
export const OIOI_DEFAULT_MODEL = "gpt-6-sol";

export const OIOI_MODELS = [
  "gpt-5.6-terra",
  "gpt-5.6-sol",
  "gpt-6-luna",
  "gpt-6-sol",
  "gpt-6-astra",
  "gpt-6.1-sol",
  "gpt-6.2-astra",
  "gpt-6.2-sol",
] as const;

export const OIOI_MODEL_CATALOG: CodexCatalogModel[] = OIOI_MODELS.map(
  (model) => ({ model, displayName: model }),
);

export const OIOI_USAGE_SCRIPT_CODE = `({
  request: {
    url: "{{baseUrl}}/dashboard/billing/subscription",
    method: "GET",
    headers: {
      "Authorization": "Bearer {{apiKey}}",
      "User-Agent": "oioi-codex/1.0"
    }
  },
  also: [{
    url: "{{baseUrl}}/dashboard/billing/usage",
    method: "GET",
    headers: {
      "Authorization": "Bearer {{apiKey}}",
      "User-Agent": "oioi-codex/1.0"
    }
  }],
  extractor: function (response) {
    if (response && response.error) {
      var message = response.error.message || response.error.type || "balance query failed";
      return { isValid: false, invalidMessage: String(message) };
    }
    var limit = Number(response && response.hard_limit_usd);
    if (!isFinite(limit)) {
      return { isValid: false, invalidMessage: "balance query failed" };
    }
    if (limit >= 100000000) {
      return { planName: "OiOi", extra: "不限额度", unit: "USD", isValid: true, remaining: -1 };
    }
    var usage = response.also && response.also[0];
    var used = usage && typeof usage.total_usage === "number" ? usage.total_usage / 100 : 0;
    var remaining = limit - used;
    if (remaining < 0) remaining = 0;
    return { planName: "OiOi", total: limit, used: used, remaining: remaining, unit: "USD", isValid: true };
  }
})`;

export function oioiUsageScript(): UsageScript {
  return createUsageScript({
    enabled: true,
    code: OIOI_USAGE_SCRIPT_CODE,
    timeout: 10,
    templateType: "general",
    autoQueryInterval: 5,
  });
}

export function isOiOiApiHost(endpoint: string): boolean {
  try {
    return new URL(endpoint).hostname.toLowerCase() === "api.oioibot.com";
  } catch {
    return false;
  }
}
