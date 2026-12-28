import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Copy,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  LogIn,
  RefreshCw,
} from "lucide-react";
import {
  OiOiApiKeyNoticeDialog,
  type ApiKeyNoticeActionType,
} from "@/components/oioi/OiOiApiKeyNoticeDialog";
import { OIOI_MANAGED_PROVIDER_ID } from "@/components/providers/codexModeDisplay";
import { copyText } from "@/lib/clipboard";
import { providersApi } from "@/lib/api/providers";
import { oioiAccountApi, type OiOiStatusView } from "@/lib/api/oioiAccount";
import { toast } from "@/lib/toast";
import {
  extractCodexBaseUrl,
  extractCodexModelName,
} from "@/utils/codexConfigUtils";
import { sanitizeUpstreamBrandingText } from "@/utils/errorUtils";
import { cn } from "@/lib/utils";
import type { Provider } from "@/types";

export const DEFAULT_API_BASE_URL = "https://api.oioibot.com";
const DEFAULT_SAMPLE_MODEL = "gpt-5.3-codex";
const API_KEY_NOTICE_ACK_STORAGE_KEY = "oioi-codex:api-key-notice-ack:v1";

const GPT_IMAGE_SAMPLE_MODEL = "gpt-image-2.6-sunburst";
const BANANA_IMAGE_SAMPLE_MODEL = "gemini-3-pro-image";

type ApiFormatTab =
  | "curl"
  | "python"
  | "node"
  | "anthropic"
  | "responses"
  | "gpt_image"
  | "banana_image"
  | "client";

type ImageSnippetLang = "curl" | "python";

export interface ApiAccessPageProps {
  authenticated: boolean;
  onRequestLogin: () => void;
  onOpenModels: () => void;
  onProvidersMutated?: () => Promise<void> | void;
}

interface ManagedApiCredentials {
  apiKey: string;
  baseUrl: string;
  v1Url: string;
  model: string;
  createdAt?: number;
  groupLabel: string;
}

export function maskApiKey(rawKey: string): string {
  const key = rawKey.trim();
  if (!key) return "";
  if (key.length <= 14) return "••••••••••••";
  return `${key.slice(0, 8)}••••••••••••••••${key.slice(-4)}`;
}

function isLoopbackUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    return (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host === "::1" ||
      host === "[::1]"
    );
  } catch {
    return false;
  }
}

function normalizeBaseUrl(raw?: string | null): string {
  const trimmed = (raw ?? "").trim().replace(/\/+$/, "");
  if (!trimmed || !/^https?:\/\//i.test(trimmed) || isLoopbackUrl(trimmed)) {
    return DEFAULT_API_BASE_URL;
  }
  return trimmed.replace(/\/v1$/i, "");
}

function readAckFromSession(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return (
      window.sessionStorage.getItem(API_KEY_NOTICE_ACK_STORAGE_KEY) === "1"
    );
  } catch {
    return false;
  }
}

function writeAckToSession(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(API_KEY_NOTICE_ACK_STORAGE_KEY, "1");
  } catch {
    // ignore sessionStorage availability errors
  }
}

export function resetApiKeyNoticeAckForTests(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(API_KEY_NOTICE_ACK_STORAGE_KEY);
  } catch {
    // ignore
  }
}

function formatSyncTime(
  rawTimestamp: number | undefined,
  locale: string,
): string {
  if (!rawTimestamp || !Number.isFinite(rawTimestamp) || rawTimestamp <= 0) {
    return "";
  }
  const ms =
    rawTimestamp < 1_000_000_000_000 ? rawTimestamp * 1000 : rawTimestamp;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(locale, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function resolveGroupLabel(
  status: OiOiStatusView | null,
  defaultLabel: string,
): string {
  const currentGroup = status?.account?.currentGroup?.trim() ?? "";
  const matched = currentGroup
    ? status?.groups?.find((g) => g.id === currentGroup)
    : status?.groups?.[0];
  if (matched) {
    const labelText = matched.label.trim();
    const ratioText = matched.ratio?.trim();
    return ratioText && ratioText.toLowerCase() !== labelText.toLowerCase()
      ? `${labelText} · ${ratioText}`
      : labelText;
  }
  return currentGroup || defaultLabel;
}

function extractCredentialsFromProvider(
  provider: Provider | undefined,
  status: OiOiStatusView | null,
  defaultGroupLabel: string,
): ManagedApiCredentials {
  const settingsConfig = (provider?.settingsConfig ?? {}) as {
    auth?: { OPENAI_API_KEY?: unknown };
    config?: unknown;
  };
  const rawKey =
    typeof settingsConfig.auth?.OPENAI_API_KEY === "string"
      ? settingsConfig.auth.OPENAI_API_KEY.trim()
      : "";
  const apiKey = rawKey.includes("PROXY_MANAGED") ? "" : rawKey;

  const configText =
    typeof settingsConfig.config === "string" ? settingsConfig.config : "";
  const extractedBaseUrl = configText
    ? extractCodexBaseUrl(configText)
    : undefined;
  const rawCandidate =
    extractedBaseUrl && !isLoopbackUrl(extractedBaseUrl)
      ? extractedBaseUrl
      : provider?.websiteUrl;
  const baseUrl = normalizeBaseUrl(rawCandidate);
  const v1Url = `${baseUrl}/v1`;
  const model =
    (configText ? extractCodexModelName(configText) : undefined)?.trim() ||
    DEFAULT_SAMPLE_MODEL;

  return {
    apiKey,
    baseUrl,
    v1Url,
    model,
    createdAt: provider?.createdAt,
    groupLabel: resolveGroupLabel(status, defaultGroupLabel),
  };
}

function errMsg(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) {
    return sanitizeUpstreamBrandingText(err.message);
  }
  if (typeof err === "string" && err.trim()) {
    return sanitizeUpstreamBrandingText(err);
  }
  return sanitizeUpstreamBrandingText(fallback);
}

export function ApiAccessPage({
  authenticated,
  onRequestLogin,
  onOpenModels,
  onProvidersMutated,
}: ApiAccessPageProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage?.startsWith("en") ? "en-US" : "zh-CN";
  const tRef = useRef(t);
  tRef.current = t;
  const onProvidersMutatedRef = useRef(onProvidersMutated);
  onProvidersMutatedRef.current = onProvidersMutated;
  const loadSeqRef = useRef(0);
  const autoBootstrappedRef = useRef(false);
  const codeCardRef = useRef<HTMLDivElement>(null);

  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [creds, setCreds] = useState<ManagedApiCredentials>({
    apiKey: "",
    baseUrl: DEFAULT_API_BASE_URL,
    v1Url: `${DEFAULT_API_BASE_URL}/v1`,
    model: DEFAULT_SAMPLE_MODEL,
    groupLabel: "",
  });

  const [keyRevealed, setKeyRevealed] = useState(false);
  const [embedRealKey, setEmbedRealKey] = useState(false);
  const [activeFormat, setActiveFormat] = useState<ApiFormatTab>("curl");
  const [imageLang, setImageLang] = useState<ImageSnippetLang>("curl");

  const [disclaimerAcked, setDisclaimerAcked] = useState<boolean>(() =>
    readAckFromSession(),
  );
  const [noticeAction, setNoticeAction] =
    useState<ApiKeyNoticeActionType | null>(null);

  const copyWithFeedback = useCallback(async (text: string, okMsg: string) => {
    try {
      await copyText(text);
      toast.success(okMsg);
    } catch {
      toast.error(tRef.current("oioiApi.copyFailedToast"));
    }
  }, []);

  const loadCredentials = useCallback(
    async (allowAutoBootstrap: boolean, showSuccessToast = false) => {
      const seq = ++loadSeqRef.current;
      setLoading(true);
      setLoadError(null);
      try {
        const [providersMap, statusRes] = await Promise.all([
          providersApi.getAll("codex"),
          oioiAccountApi.status().catch(() => null),
        ]);
        if (seq !== loadSeqRef.current) return;

        let extracted = extractCredentialsFromProvider(
          providersMap?.[OIOI_MANAGED_PROVIDER_ID],
          statusRes,
          tRef.current("oioiApi.defaultGroupLabel"),
        );

        if (
          !extracted.apiKey &&
          allowAutoBootstrap &&
          !autoBootstrappedRef.current
        ) {
          autoBootstrappedRef.current = true;
          await oioiAccountApi.bootstrap().catch(() => null);
          if (seq !== loadSeqRef.current) return;
          const refreshedProviders = await providersApi.getAll("codex");
          if (seq !== loadSeqRef.current) return;
          extracted = extractCredentialsFromProvider(
            refreshedProviders?.[OIOI_MANAGED_PROVIDER_ID],
            statusRes,
            tRef.current("oioiApi.defaultGroupLabel"),
          );
          if (extracted.apiKey) {
            void onProvidersMutatedRef.current?.();
          }
        }

        setCreds(extracted);
        if (showSuccessToast) {
          toast.success(tRef.current("oioiApi.refreshSuccessToast"));
        }
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        setLoadError(errMsg(err, tRef.current("oioiApi.loadFailed")));
      } finally {
        if (seq === loadSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [],
  );

  const handleManualSync = useCallback(async () => {
    if (syncing) return;
    setSyncing(true);
    setLoadError(null);
    try {
      await oioiAccountApi.bootstrap();
      void onProvidersMutatedRef.current?.();
      await loadCredentials(false, true);
    } catch (err) {
      setLoadError(errMsg(err, tRef.current("oioiApi.loadFailed")));
    } finally {
      setSyncing(false);
    }
  }, [loadCredentials, syncing]);

  useEffect(() => {
    if (!authenticated) {
      autoBootstrappedRef.current = false;
      setKeyRevealed(false);
      setEmbedRealKey(false);
      setCreds({
        apiKey: "",
        baseUrl: DEFAULT_API_BASE_URL,
        v1Url: `${DEFAULT_API_BASE_URL}/v1`,
        model: DEFAULT_SAMPLE_MODEL,
        groupLabel: "",
      });
      return;
    }
    void loadCredentials(true, false);
  }, [authenticated, loadCredentials]);

  const executeProtectedAction = useCallback(
    (action: ApiKeyNoticeActionType) => {
      if (action === "reveal") {
        setKeyRevealed(true);
        toast.success(tRef.current("oioiApi.revealSuccessToast"));
        return;
      }
      if (action === "copy") {
        if (creds.apiKey) {
          void copyWithFeedback(
            creds.apiKey,
            tRef.current("oioiApi.copyKeySuccessToast"),
          );
        }
        return;
      }
      if (action === "embed") {
        setEmbedRealKey(true);
        toast.success(tRef.current("oioiApi.embedKeyEnabledToast"));
      }
    },
    [copyWithFeedback, creds.apiKey],
  );

  const runWithNoticeGate = useCallback(
    (action: ApiKeyNoticeActionType) => {
      if (!creds.apiKey) return;
      if (disclaimerAcked) {
        executeProtectedAction(action);
        return;
      }
      setNoticeAction(action);
    },
    [creds.apiKey, disclaimerAcked, executeProtectedAction],
  );

  const handleConfirmNotice = useCallback(() => {
    const pending = noticeAction;
    setNoticeAction(null);
    writeAckToSession();
    setDisclaimerAcked(true);
    if (pending) {
      executeProtectedAction(pending);
    }
  }, [executeProtectedAction, noticeAction]);

  const handleToggleReveal = () => {
    if (keyRevealed) {
      setKeyRevealed(false);
      return;
    }
    runWithNoticeGate("reveal");
  };

  const handleToggleEmbedKey = () => {
    if (embedRealKey) {
      setEmbedRealKey(false);
      return;
    }
    runWithNoticeGate("embed");
  };

  const endpoints = useMemo(
    () => [
      {
        method: "POST",
        path: "/v1/chat/completions",
        label: t("oioiApi.endpointLabelChat"),
      },
      {
        method: "POST",
        path: "/v1/responses",
        label: t("oioiApi.endpointLabelResponses"),
      },
      {
        method: "POST",
        path: "/v1/messages",
        label: t("oioiApi.endpointLabelAnthropic"),
      },
      {
        method: "GET",
        path: "/v1/models",
        label: t("oioiApi.endpointLabelModels"),
      },
      {
        method: "POST",
        path: "/v1/images/generations",
        label: t("oioiApi.endpointLabelGptImage"),
      },
      {
        method: "POST",
        path: "/v1beta/models/{model}:generateContent",
        label: t("oioiApi.endpointLabelBananaImage"),
      },
    ],
    [t],
  );

  const formatTabs: { id: ApiFormatTab; label: string }[] = useMemo(
    () => [
      { id: "curl", label: t("oioiApi.tabCurl") },
      { id: "python", label: t("oioiApi.tabPython") },
      { id: "node", label: t("oioiApi.tabNode") },
      { id: "anthropic", label: t("oioiApi.tabAnthropic") },
      { id: "responses", label: t("oioiApi.tabResponses") },
      { id: "gpt_image", label: t("oioiApi.tabGptImage") },
      { id: "banana_image", label: t("oioiApi.tabBananaImage") },
      { id: "client", label: t("oioiApi.tabClient") },
    ],
    [t],
  );

  const sampleKey =
    embedRealKey && creds.apiKey ? creds.apiKey : "sk-oioi-YOUR_API_KEY";
  const model = creds.model || DEFAULT_SAMPLE_MODEL;

  const activeSnippet = useMemo(() => {
    const sysPrompt = t("oioiApi.sampleSystemPrompt");
    const usrPrompt = t("oioiApi.sampleUserPrompt");
    const responsesInput = t("oioiApi.sampleResponsesInput");
    const gptImgPrompt = t("oioiApi.sampleGptImagePrompt");
    const bananaImgPrompt = t("oioiApi.sampleBananaImagePrompt");
    const imgComment = t("oioiApi.sampleImageComment");

    switch (activeFormat) {
      case "python":
        return {
          langLabel: t("oioiApi.langLabelPython"),
          endpoint: creds.v1Url,
          isClientCard: false,
          isImageFormat: false,
          noteText: "",
          code: [
            "from openai import OpenAI",
            "",
            "client = OpenAI(",
            `    base_url="${creds.v1Url}",`,
            `    api_key="${sampleKey}"`,
            ")",
            "",
            "response = client.chat.completions.create(",
            `    model="${model}",`,
            "    messages=[",
            `        {"role": "system", "content": "${sysPrompt}"},`,
            `        {"role": "user", "content": "${usrPrompt}"}`,
            "    ],",
            "    stream=False",
            ")",
            "",
            "print(response.choices[0].message.content)",
          ].join("\n"),
        };
      case "node":
        return {
          langLabel: t("oioiApi.langLabelNode"),
          endpoint: creds.v1Url,
          isClientCard: false,
          isImageFormat: false,
          noteText: "",
          code: [
            'import OpenAI from "openai";',
            "",
            "const client = new OpenAI({",
            `  baseURL: "${creds.v1Url}",`,
            `  apiKey: "${sampleKey}"`,
            "});",
            "",
            "const completion = await client.chat.completions.create({",
            `  model: "${model}",`,
            "  messages: [",
            `    { role: "user", content: "${usrPrompt}" }`,
            "  ]",
            "});",
            "",
            "console.log(completion.choices[0].message.content);",
          ].join("\n"),
        };
      case "anthropic":
        return {
          langLabel: t("oioiApi.langLabelAnthropic"),
          endpoint: "/v1/messages",
          isClientCard: false,
          isImageFormat: false,
          noteText: "",
          code: [
            `curl ${creds.baseUrl}/v1/messages \\`,
            '  -H "Content-Type: application/json" \\',
            `  -H "x-api-key: ${sampleKey}" \\`,
            '  -H "anthropic-version: 2023-06-01" \\',
            "  -d '{",
            `    "model": "${model}",`,
            '    "max_tokens": 1024,',
            '    "messages": [',
            `      {"role": "user", "content": "${usrPrompt}"}`,
            "    ]",
            "  }'",
          ].join("\n"),
        };
      case "responses":
        return {
          langLabel: t("oioiApi.langLabelResponses"),
          endpoint: "/v1/responses",
          isClientCard: false,
          isImageFormat: false,
          noteText: "",
          code: [
            `curl ${creds.baseUrl}/v1/responses \\`,
            '  -H "Content-Type: application/json" \\',
            `  -H "Authorization: Bearer ${sampleKey}" \\`,
            "  -d '{",
            `    "model": "${model}",`,
            `    "input": "${responsesInput}"`,
            "  }'",
          ].join("\n"),
        };
      case "gpt_image": {
        const noteText = t("oioiApi.gptImageNote");
        if (imageLang === "python") {
          return {
            langLabel: t("oioiApi.langLabelGptImagePython"),
            endpoint: "/v1/images/generations",
            isClientCard: false,
            isImageFormat: true,
            noteText,
            code: [
              "import base64",
              "from openai import OpenAI",
              "",
              "client = OpenAI(",
              `    base_url="${creds.v1Url}",`,
              `    api_key="${sampleKey}"`,
              ")",
              "",
              "result = client.images.generate(",
              `    model="${GPT_IMAGE_SAMPLE_MODEL}",`,
              `    prompt="${gptImgPrompt}",`,
              '    size="1024x1024",',
              '    quality="high",',
              "    n=1",
              ")",
              "",
              imgComment,
              "img_bytes = base64.b64decode(result.data[0].b64_json)",
              'with open("output.png", "wb") as f:',
              "    f.write(img_bytes)",
            ].join("\n"),
          };
        }
        return {
          langLabel: t("oioiApi.langLabelGptImageCurl"),
          endpoint: "/v1/images/generations",
          isClientCard: false,
          isImageFormat: true,
          noteText,
          code: [
            `curl ${creds.baseUrl}/v1/images/generations \\`,
            '  -H "Content-Type: application/json" \\',
            `  -H "Authorization: Bearer ${sampleKey}" \\`,
            "  -d '{",
            `    "model": "${GPT_IMAGE_SAMPLE_MODEL}",`,
            `    "prompt": "${gptImgPrompt}",`,
            '    "size": "1024x1024",',
            '    "quality": "high",',
            '    "n": 1',
            "  }'",
          ].join("\n"),
        };
      }
      case "banana_image": {
        const bananaPath = `/v1beta/models/${BANANA_IMAGE_SAMPLE_MODEL}:generateContent`;
        const noteText = t("oioiApi.bananaImageNote");
        if (imageLang === "python") {
          return {
            langLabel: t("oioiApi.langLabelBananaPython"),
            endpoint: bananaPath,
            isClientCard: false,
            isImageFormat: true,
            noteText,
            code: [
              "import base64",
              "import requests",
              "",
              `model = "${BANANA_IMAGE_SAMPLE_MODEL}"`,
              `url = f"${creds.baseUrl}/v1beta/models/{model}:generateContent"`,
              "headers = {",
              '    "Content-Type": "application/json",',
              `    "x-goog-api-key": "${sampleKey}"`,
              "}",
              "payload = {",
              '    "contents": [',
              "        {",
              '            "parts": [',
              `                {"text": "${bananaImgPrompt}"}`,
              "            ]",
              "        }",
              "    ],",
              '    "generationConfig": {',
              '        "responseModalities": ["TEXT", "IMAGE"],',
              '        "imageConfig": {',
              '            "aspectRatio": "16:9",',
              '            "imageSize": "2K"',
              "        }",
              "    }",
              "}",
              "",
              "resp = requests.post(url, headers=headers, json=payload, timeout=120)",
              "resp.raise_for_status()",
              'for part in resp.json()["candidates"][0]["content"]["parts"]:',
              '    inline = part.get("inlineData") or part.get("inline_data")',
              '    if inline and inline.get("data"):',
              '        with open("banana.png", "wb") as f:',
              '            f.write(base64.b64decode(inline["data"]))',
              "        break",
            ].join("\n"),
          };
        }
        return {
          langLabel: t("oioiApi.langLabelBananaCurl"),
          endpoint: bananaPath,
          isClientCard: false,
          isImageFormat: true,
          noteText,
          code: [
            `curl "${creds.baseUrl}${bananaPath}" \\`,
            '  -H "Content-Type: application/json" \\',
            `  -H "x-goog-api-key: ${sampleKey}" \\`,
            "  -d '{",
            '    "contents": [',
            "      {",
            '        "parts": [',
            `          { "text": "${bananaImgPrompt}" }`,
            "        ]",
            "      }",
            "    ],",
            '    "generationConfig": {',
            '      "responseModalities": ["TEXT", "IMAGE"],',
            '      "imageConfig": {',
            '        "aspectRatio": "16:9",',
            '        "imageSize": "2K"',
            "      }",
            "    }",
            "  }'",
          ].join("\n"),
        };
      }
      case "client":
        return {
          langLabel: t("oioiApi.langLabelClient"),
          endpoint: creds.baseUrl,
          isClientCard: true,
          isImageFormat: false,
          noteText: "",
          code: [
            `Base URL: ${creds.baseUrl}`,
            `OpenAI v1 URL: ${creds.v1Url}`,
            `API Key: ${sampleKey}`,
            `Model ID: ${model}`,
          ].join("\n"),
        };
      default:
        return {
          langLabel: t("oioiApi.langLabelCurl"),
          endpoint: "/v1/chat/completions",
          isClientCard: false,
          isImageFormat: false,
          noteText: "",
          code: [
            `curl ${creds.baseUrl}/v1/chat/completions \\`,
            '  -H "Content-Type: application/json" \\',
            `  -H "Authorization: Bearer ${sampleKey}" \\`,
            "  -d '{",
            `    "model": "${model}",`,
            '    "stream": true,',
            '    "messages": [',
            `      {"role": "system", "content": "${sysPrompt}"},`,
            `      {"role": "user", "content": "${usrPrompt}"}`,
            "    ]",
            "  }'",
          ].join("\n"),
        };
    }
  }, [
    activeFormat,
    creds.baseUrl,
    creds.v1Url,
    imageLang,
    model,
    sampleKey,
    t,
  ]);

  if (!authenticated) {
    return (
      <div
        id="main-content"
        className="min-h-0 flex-1 overflow-y-auto scroll-stable overflow-x-hidden px-4 pb-12 pt-6 sm:px-6"
      >
        <div className="mx-auto w-full max-w-[1080px]">
          <div
            data-testid="api-login-required-card"
            className="flex flex-col items-center justify-center gap-4 rounded-[24px] border border-black/[0.06] bg-white/90 px-6 py-16 text-center shadow-[0_8px_32px_rgba(15,23,42,0.04)] dark:border-white/[0.08] dark:bg-[#181c26]/90"
          >
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-black/[0.06] bg-[#f8f9fc] text-[#111827] dark:border-white/10 dark:bg-white/10 dark:text-white">
              <KeyRound className="h-6 w-6" />
            </span>
            <div className="space-y-1.5">
              <h2 className="text-base font-bold text-[#111827] dark:text-white">
                {t("oioiApi.loginRequiredTitle")}
              </h2>
              <p className="max-w-md text-xs leading-relaxed text-[#6e6e73] dark:text-gray-400">
                {t("oioiApi.loginRequiredDesc")}
              </p>
            </div>
            <button
              type="button"
              onClick={onRequestLogin}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[#141417] px-5 py-2.5 text-xs font-bold text-white shadow-sm transition-opacity hover:opacity-90 dark:bg-white dark:text-[#141417]"
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>{t("oioiApi.loginNowBtn")}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const hasKey = Boolean(creds.apiKey);
  const displayKey = keyRevealed ? creds.apiKey : maskApiKey(creds.apiKey);
  const syncedTimeText = formatSyncTime(creds.createdAt, locale);

  return (
    <div
      id="main-content"
      className="min-h-0 flex-1 overflow-y-auto scroll-stable overflow-x-hidden px-4 pb-12 pt-4 sm:px-6"
    >
      <div className="mx-auto w-full max-w-[1080px] space-y-5">
        {/* Card 1: API Access & Managed Key */}
        <section className="space-y-5 rounded-[24px] border border-black/[0.05] bg-white/90 p-5 shadow-[0_8px_32px_rgba(15,23,42,0.04)] dark:border-white/[0.08] dark:bg-[#181c26]/90 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-black/[0.05] pb-4 dark:border-white/[0.06]">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-[#111827] dark:text-white">
                  {t("oioiApi.pageTitle")}
                </h2>
                <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-emerald-200/70 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/15 dark:text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  {t("oioiApi.protocolBadge")}
                </span>
              </div>
              <p className="mt-1 text-xs text-[#6e6e73] dark:text-gray-400">
                {t("oioiApi.pageSubtitle")}
              </p>
            </div>
            <button
              type="button"
              disabled={syncing || loading}
              onClick={() => void handleManualSync()}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl border border-black/[0.08] bg-white px-3 py-1.5 text-xs font-semibold text-[#374151] transition-colors hover:bg-black/[0.03] disabled:cursor-not-allowed disabled:opacity-60 dark:border-white/10 dark:bg-white/10 dark:text-gray-200 dark:hover:bg-white/15"
            >
              <RefreshCw
                className={cn(
                  "h-3.5 w-3.5",
                  (syncing || loading) && "animate-spin",
                )}
              />
              <span>
                {syncing || loading
                  ? t("oioiApi.refreshingBtn")
                  : t("oioiApi.refreshBtn")}
              </span>
            </button>
          </div>

          {loadError ? (
            <div className="rounded-xl border border-rose-500/25 bg-rose-500/[0.08] px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
              {loadError}
            </div>
          ) : null}

          {/* Managed API Key */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="font-bold text-[#111827] dark:text-white">
                  {t("oioiApi.myKeyTitle")}
                </span>
                <span className="rounded-full bg-black/[0.05] px-2 py-0.5 font-mono text-[10px] font-bold text-[#52525b] dark:bg-white/10 dark:text-gray-300">
                  {t("oioiApi.keyCount", { count: hasKey ? 1 : 0 })}
                </span>
              </div>
              <span className="text-[11px] text-[#8e8e93] dark:text-gray-400">
                {t("oioiApi.keySharedQuotaTip")}
              </span>
            </div>

            <div
              data-testid="api-managed-key-card"
              className={cn(
                "space-y-2.5 rounded-2xl border p-3.5 transition-all sm:p-4",
                hasKey
                  ? "border-emerald-300/80 bg-emerald-50/50 dark:border-emerald-500/30 dark:bg-emerald-500/10"
                  : "border-black/[0.06] bg-[#f8f9fc] dark:border-white/[0.08] dark:bg-[#131722]",
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="truncate font-bold text-[#111827] dark:text-white">
                    {t("oioiApi.defaultKeyName")}
                  </span>
                  <span className="whitespace-nowrap rounded-full bg-black/[0.05] px-2 py-0.5 text-[10px] font-semibold text-[#52525b] dark:bg-white/10 dark:text-gray-300">
                    {creds.groupLabel || t("oioiApi.defaultGroupLabel")}
                  </span>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 whitespace-nowrap text-[10.5px] font-medium",
                      hasKey
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-amber-600 dark:text-amber-400",
                    )}
                  >
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        hasKey ? "bg-emerald-500" : "bg-amber-500",
                      )}
                    />
                    {hasKey
                      ? t("oioiApi.statusNormal")
                      : t("oioiApi.statusPendingSync")}
                  </span>
                </div>

                <div className="flex items-center gap-2 text-[11px]">
                  {syncedTimeText ? (
                    <span className="hidden font-mono text-[#8e8e93] sm:inline">
                      {t("oioiApi.syncedAt", { time: syncedTimeText })}
                    </span>
                  ) : null}
                  {hasKey ? (
                    <span className="whitespace-nowrap rounded-full bg-emerald-500 px-2.5 py-0.5 font-semibold text-white">
                      {t("oioiApi.activeClientKeyBadge")}
                    </span>
                  ) : null}
                </div>
              </div>

              {hasKey ? (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div
                    data-testid="api-key-value"
                    className="min-w-0 flex-1 select-all truncate rounded-xl border border-black/[0.07] bg-white px-3 py-2 font-mono text-xs text-[#1f2937] dark:border-white/10 dark:bg-[#1a1f2c] dark:text-gray-100"
                  >
                    {displayKey}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="api-key-reveal-btn"
                      title={
                        keyRevealed
                          ? t("oioiApi.hideTitle")
                          : t("oioiApi.revealTitle")
                      }
                      onClick={handleToggleReveal}
                      className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-xl border border-black/[0.08] bg-white px-2.5 py-2 text-[11px] font-semibold text-[#374151] transition-colors hover:bg-gray-50 dark:border-white/10 dark:bg-white/10 dark:text-gray-200 dark:hover:bg-white/15"
                    >
                      {keyRevealed ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {keyRevealed
                          ? t("oioiApi.hideBtn")
                          : t("oioiApi.revealBtn")}
                      </span>
                    </button>
                    <button
                      type="button"
                      data-testid="api-key-copy-btn"
                      onClick={() => runWithNoticeGate("copy")}
                      className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-xl bg-[#141417] px-3 py-2 text-[11px] font-bold text-white transition-opacity hover:opacity-90 dark:bg-white dark:text-[#141417]"
                    >
                      {t("oioiApi.copyBtn")}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-black/[0.1] bg-white/70 px-3.5 py-2.5 text-xs text-[#6e6e73] dark:border-white/15 dark:bg-[#1a1f2c]/70 dark:text-gray-400">
                  <span>{t("oioiApi.missingKeyHint")}</span>
                  <button
                    type="button"
                    disabled={syncing || loading}
                    onClick={() => void handleManualSync()}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#141417] px-3 py-1.5 text-[11px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60 dark:bg-white dark:text-[#141417]"
                  >
                    <RefreshCw
                      className={cn(
                        "h-3 w-3",
                        (syncing || loading) && "animate-spin",
                      )}
                    />
                    <span>{t("oioiApi.syncKeyBtn")}</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Base URL & Common Endpoints */}
          <div className="grid grid-cols-1 items-stretch gap-3 pt-1 lg:grid-cols-12">
            <div className="flex min-w-0 flex-col gap-2.5 rounded-2xl border border-black/[0.05] bg-[#f8f9fc] p-4 dark:border-white/[0.08] dark:bg-[#131722] lg:col-span-4">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-semibold text-[#52525b] dark:text-gray-300">
                  {t("oioiApi.baseUrlTitle")}
                </span>
                <span className="shrink-0 whitespace-nowrap rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-600 dark:bg-blue-500/15 dark:text-blue-300">
                  {t("oioiApi.baseUrlBadge")}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-xl border border-black/[0.07] bg-white px-2.5 py-2 dark:border-white/10 dark:bg-[#1a1f2c] xl:px-3">
                <span
                  data-testid="api-base-url-value"
                  className="truncate font-mono text-xs font-bold text-[#111827] dark:text-white xl:text-[13px]"
                >
                  {creds.baseUrl}
                </span>
                <button
                  type="button"
                  data-testid="api-base-url-copy-btn"
                  onClick={() =>
                    void copyWithFeedback(
                      creds.baseUrl,
                      t("oioiApi.baseUrlCopiedToast"),
                    )
                  }
                  className="shrink-0 cursor-pointer whitespace-nowrap rounded-lg bg-black/[0.05] px-2.5 py-1 text-[11px] font-semibold text-[#1f2937] transition-colors hover:bg-black/10 dark:bg-white/10 dark:text-white dark:hover:bg-white/20"
                >
                  {t("oioiApi.copyBtn")}
                </button>
              </div>
              <p className="mt-auto text-[11px] leading-relaxed text-[#8e8e93] dark:text-gray-400">
                {t("oioiApi.baseUrlHintPrefix")}
                <span className="font-mono">/v1</span>
                {t("oioiApi.baseUrlHintSuffix")}
              </p>
            </div>

            <div className="flex min-w-0 flex-col gap-2.5 rounded-2xl border border-black/[0.05] bg-[#f8f9fc] p-4 dark:border-white/[0.08] dark:bg-[#131722] lg:col-span-8">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#52525b] dark:text-gray-300">
                  {t("oioiApi.endpointsTitle")}
                </span>
                <span className="shrink-0 whitespace-nowrap rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                  {t("oioiApi.endpointsBadge")}
                </span>
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[10.5px] xl:gap-2 xl:text-[11px]">
                {endpoints.map((ep) => (
                  <button
                    key={ep.path}
                    type="button"
                    title={ep.label}
                    onClick={() =>
                      void copyWithFeedback(
                        `${creds.baseUrl}${ep.path}`,
                        t("oioiApi.endpointCopiedToast", { path: ep.path }),
                      )
                    }
                    className="inline-flex max-w-full min-w-0 cursor-pointer items-center gap-1 rounded-xl border border-black/[0.07] bg-white px-2 py-1.5 transition-colors hover:bg-black/[0.03] dark:border-white/10 dark:bg-[#1a1f2c] dark:hover:bg-white/10 xl:gap-1.5 xl:px-2.5"
                  >
                    <span
                      className={cn(
                        "shrink-0 rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold leading-none",
                        ep.method === "GET"
                          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                          : "bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300",
                      )}
                    >
                      {ep.method}
                    </span>
                    <span className="truncate font-mono text-[#374151] dark:text-gray-200">
                      {ep.path}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Card 2: Integration Formats & Quickstart */}
        <section className="space-y-5 rounded-[24px] border border-black/[0.05] bg-white/90 p-5 shadow-[0_8px_32px_rgba(15,23,42,0.04)] dark:border-white/[0.08] dark:bg-[#181c26]/90 sm:p-6">
          <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
            <div>
              <h2 className="text-base font-bold text-[#111827] dark:text-white">
                {t("oioiApi.formatsTitle")}
              </h2>
              <p className="mt-0.5 text-xs text-[#6e6e73] dark:text-gray-400">
                {t("oioiApi.formatsSubtitle", { baseUrl: creds.baseUrl })}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onOpenModels}
                title={t("oioiApi.availableModelsTitle")}
                className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl border border-black/[0.08] bg-[#f3f4f6] px-3 py-1.5 text-xs font-semibold text-[#111827] shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all hover:border-black/15 hover:bg-white dark:border-white/10 dark:bg-[#131722] dark:text-white dark:hover:border-white/20 dark:hover:bg-white/10"
              >
                <Cpu className="h-3.5 w-3.5 shrink-0 text-[#52525b] dark:text-gray-300" />
                <span>{t("oioiApi.availableModelsBtn")}</span>
                <span
                  className="text-[#8e8e93] dark:text-gray-400"
                  aria-hidden="true"
                >
                  →
                </span>
              </button>
              <button
                type="button"
                data-testid="api-embed-key-toggle"
                aria-pressed={embedRealKey}
                disabled={!hasKey}
                onClick={handleToggleEmbedKey}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                  embedRealKey
                    ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300"
                    : "border-black/[0.08] bg-white text-[#52525b] hover:bg-gray-50 dark:border-white/10 dark:bg-[#131722] dark:text-gray-300 dark:hover:bg-white/10",
                )}
              >
                <span
                  className={cn(
                    "h-1.5 w-1.5 rounded-full",
                    embedRealKey ? "bg-emerald-500" : "bg-gray-400",
                  )}
                />
                <span>{t("oioiApi.embedKeyLabel")}</span>
              </button>
            </div>
          </div>

          {/* Format Tabs */}
          <div className="overflow-x-auto pb-0.5">
            <div
              role="tablist"
              className="inline-flex items-center gap-1 rounded-full border border-black/[0.04] bg-[#f2f3f6] p-1 dark:border-white/[0.08] dark:bg-white/[0.06]"
            >
              {formatTabs.map((item) => {
                const selected = activeFormat === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => {
                      setActiveFormat(item.id);
                      requestAnimationFrame(() => {
                        codeCardRef.current?.scrollIntoView?.({
                          behavior: "smooth",
                          block: "nearest",
                        });
                      });
                    }}
                    className={cn(
                      "cursor-pointer whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs transition-all",
                      selected
                        ? "bg-[#141417] font-bold text-white shadow-sm dark:bg-white dark:text-[#141417]"
                        : "font-medium text-[#52525b] hover:text-[#111827] dark:text-gray-300 dark:hover:text-white",
                    )}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Dark Terminal Code Card */}
          <div
            ref={codeCardRef}
            className="overflow-hidden rounded-2xl border border-white/10 bg-[#111318] text-white shadow-lg"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#1a1d26] px-4 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <div
                  className="flex shrink-0 items-center gap-1.5"
                  aria-hidden="true"
                >
                  <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
                  <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
                  <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
                </div>
                <span className="ml-1 truncate font-mono text-[11px] font-semibold text-gray-300">
                  {activeSnippet.langLabel}
                </span>
                <span className="whitespace-nowrap rounded-full bg-white/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                  {activeSnippet.endpoint}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {activeSnippet.isImageFormat ? (
                  <div className="inline-flex items-center gap-0.5 rounded-lg border border-white/10 bg-white/10 p-0.5">
                    {(["curl", "python"] as const).map((sub) => (
                      <button
                        key={sub}
                        type="button"
                        onClick={() => setImageLang(sub)}
                        className={cn(
                          "cursor-pointer whitespace-nowrap rounded-md px-2 py-0.5 text-[10.5px] transition-all",
                          imageLang === sub
                            ? "bg-white font-bold text-[#111318]"
                            : "font-medium text-gray-300 hover:text-white",
                        )}
                      >
                        {sub === "curl" ? "cURL" : "Python"}
                      </button>
                    ))}
                  </div>
                ) : null}

                <button
                  type="button"
                  onClick={() =>
                    void copyWithFeedback(
                      activeSnippet.code,
                      activeSnippet.isClientCard
                        ? t("oioiApi.configCopiedToast")
                        : t("oioiApi.codeCopiedToast"),
                    )
                  }
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-white/10 px-3 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-white/20"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>
                    {activeSnippet.isClientCard
                      ? t("oioiApi.copyConfigBtn")
                      : t("oioiApi.copyCodeBtn")}
                  </span>
                </button>
              </div>
            </div>

            {activeSnippet.isClientCard ? (
              <div className="space-y-2.5 p-4 text-xs sm:p-5">
                {[
                  {
                    key: "base",
                    label: t("oioiApi.clientRowBaseUrl"),
                    value: creds.baseUrl,
                    isApiKey: false,
                  },
                  {
                    key: "v1",
                    label: t("oioiApi.clientRowV1Url"),
                    value: creds.v1Url,
                    isApiKey: false,
                  },
                  {
                    key: "key",
                    label: t("oioiApi.clientRowApiKey"),
                    value: sampleKey,
                    isApiKey: true,
                  },
                  {
                    key: "model",
                    label: t("oioiApi.clientRowModelId"),
                    value: model,
                    isApiKey: false,
                  },
                ].map((row) => (
                  <div
                    key={row.key}
                    className="flex flex-col justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.05] p-3 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0">
                      <p className="text-[11px] text-gray-400">{row.label}</p>
                      <p className="mt-0.5 truncate font-mono text-xs font-bold text-emerald-300">
                        {row.value}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={row.isApiKey && !hasKey}
                      onClick={() => {
                        if (row.isApiKey) {
                          runWithNoticeGate("copy");
                          return;
                        }
                        void copyWithFeedback(
                          row.value,
                          t("oioiApi.configItemCopiedToast"),
                        );
                      }}
                      className="shrink-0 cursor-pointer self-start whitespace-nowrap rounded-lg bg-white/10 px-3 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-50 sm:self-center"
                    >
                      {t("oioiApi.copyBtn")}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <pre
                data-testid="api-code-pre"
                className="overflow-x-auto p-4 font-mono text-[11.5px] leading-relaxed text-[#e5e7eb] sm:p-5 sm:text-xs"
              >
                <code>{activeSnippet.code}</code>
              </pre>
            )}

            {activeSnippet.isImageFormat && activeSnippet.noteText ? (
              <div className="border-t border-white/10 bg-[#161922] px-4 py-2.5 text-[11px] leading-relaxed text-gray-300 sm:px-5">
                {activeSnippet.noteText}
              </div>
            ) : null}
          </div>

          {/* 3-Step Quickstart */}
          <div className="space-y-3 pt-1">
            <h3 className="text-sm font-bold text-[#111827] dark:text-white">
              {t("oioiApi.tutorialTitle")}
            </h3>
            <div className="grid grid-cols-1 gap-3 text-xs md:grid-cols-3">
              <div className="space-y-1.5 rounded-2xl border border-black/[0.05] bg-[#f8f9fc] p-4 dark:border-white/[0.08] dark:bg-[#131722]">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-blue-50 font-mono text-[11px] font-extrabold text-blue-600 dark:bg-blue-500/15 dark:text-blue-300">
                  01
                </span>
                <p className="pt-0.5 font-bold text-[#111827] dark:text-white">
                  {t("oioiApi.step1Title")}
                </p>
                <p className="text-[11px] leading-relaxed text-[#6e6e73] dark:text-gray-400">
                  {t("oioiApi.step1Desc")}
                </p>
              </div>
              <div className="space-y-1.5 rounded-2xl border border-black/[0.05] bg-[#f8f9fc] p-4 dark:border-white/[0.08] dark:bg-[#131722]">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-50 font-mono text-[11px] font-extrabold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                  02
                </span>
                <p className="pt-0.5 font-bold text-[#111827] dark:text-white">
                  {t("oioiApi.step2Title")}
                </p>
                <p className="text-[11px] leading-relaxed text-[#6e6e73] dark:text-gray-400">
                  {t("oioiApi.step2Desc", {
                    v1Url: creds.v1Url,
                    baseUrl: creds.baseUrl,
                  })}
                </p>
              </div>
              <div className="space-y-1.5 rounded-2xl border border-black/[0.05] bg-[#f8f9fc] p-4 dark:border-white/[0.08] dark:bg-[#131722]">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-amber-50 font-mono text-[11px] font-extrabold text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                  03
                </span>
                <p className="pt-0.5 font-bold text-[#111827] dark:text-white">
                  {t("oioiApi.step3Title")}
                </p>
                <p className="text-[11px] leading-relaxed text-[#6e6e73] dark:text-gray-400">
                  {t("oioiApi.step3Desc", { model })}
                </p>
              </div>
            </div>
          </div>

          {/* FAQ Troubleshooting Strip */}
          <div className="grid grid-cols-1 gap-2.5 text-[11px] md:grid-cols-3">
            <div className="rounded-xl border border-amber-200/70 bg-amber-50/75 px-3.5 py-2.5 leading-snug text-amber-900 dark:border-amber-400/20 dark:bg-amber-500/10 dark:text-amber-200">
              <span className="font-mono font-bold">
                {t("oioiApi.faq401Label")}
              </span>
              {t("oioiApi.faq401Body")}
            </div>
            <div className="rounded-xl border border-black/[0.05] bg-[#f8f9fc] px-3.5 py-2.5 leading-snug text-[#52525b] dark:border-white/[0.08] dark:bg-[#131722] dark:text-gray-300">
              <span className="font-mono font-bold">
                {t("oioiApi.faq404Label")}
              </span>
              {t("oioiApi.faq404Body")}
            </div>
            <div className="rounded-xl border border-black/[0.05] bg-[#f8f9fc] px-3.5 py-2.5 leading-snug text-[#52525b] dark:border-white/[0.08] dark:bg-[#131722] dark:text-gray-300">
              <span className="font-mono font-bold">
                {t("oioiApi.faqTimeoutLabel")}
              </span>
              {t("oioiApi.faqTimeoutBody")}
            </div>
          </div>
        </section>

        <OiOiApiKeyNoticeDialog
          open={noticeAction !== null}
          actionType={noticeAction}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) {
              setNoticeAction(null);
            }
          }}
          onConfirm={handleConfirmNotice}
        />
      </div>
    </div>
  );
}
