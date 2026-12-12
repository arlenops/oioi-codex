#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DEFAULT_MODEL = "chatgpt-image";
const BUILTIN_SKILL_ID = "chatgpt-image";
const BUILTIN_SKILLS_CONFIG_FILENAME = "oioi-builtin-skills.json";
const DEFAULT_OUT_DIR = "./generated-images";
const REQUEST_TIMEOUT_MS = 180_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const USER_AGENT = "oioi-codex-skill-chatgpt-image/1.0";
const VALID_OUTPUT_FORMATS = new Set(["png", "jpeg", "webp"]);
const VALID_RESPONSE_FORMATS = new Set(["b64_json", "url"]);

function printUsage() {
  const usage = `Usage:
  node chatgpt_image.mjs generate --prompt <text> [options]
  node chatgpt_image.mjs edit --image <path> [--image <path> ...] --prompt <text> [options]

Options:
  -p, --prompt <text>           Prompt text
      --prompt-file <path>      Read prompt text from UTF-8 file
  -m, --model <id>              Model name (default: configured in OiOi-Codex or ${DEFAULT_MODEL})
  -o, --out <path>              Explicit output file path
      --out-dir <dir>           Output directory when --out is omitted (default: ${DEFAULT_OUT_DIR})
  -i, --image <path>            Input image path for edit (repeatable)
      --mask <path>             Optional mask image path for edit
      --size <value>            Image size (e.g. 1024x1024, 1536x1024, 1024x1536, auto)
      --quality <value>         Image quality (e.g. low, medium, high, auto)
      --background <value>      Background mode (e.g. transparent, opaque, auto)
      --output-format <fmt>     Output image format (png, jpeg, webp)
      --format <fmt>            Alias for --output-format
      --response-format <fmt>   API response format (b64_json, url)
      --n <count>               Number of variants (1-10)
      --base-url <url>          Override Codex config base_url
      --api-key <key>           Override API key
      --overwrite               Allow overwriting existing file at --out
      --dry-run                 Validate config and print sanitized request plan
  -h, --help                    Show this help message
`;
  process.stdout.write(usage);
}

function parseCliArgs(argv) {
  let index = 0;
  let command = null;

  if (argv.length === 0) {
    throw new Error(
      "缺少参数。请传入 generate 或 edit 子命令，使用 --help 查看说明。",
    );
  }

  if (argv[0] === "-h" || argv[0] === "--help") {
    return { help: true };
  }

  if (!argv[0].startsWith("-")) {
    const candidate = argv[0];
    if (candidate !== "generate" && candidate !== "edit") {
      throw new Error(`未知子命令 "${candidate}"，仅支持 generate 或 edit。`);
    }
    command = candidate;
    index = 1;
  } else {
    command = "generate";
  }

  const options = {
    help: false,
    command,
    prompt: undefined,
    promptFile: undefined,
    model: undefined,
    out: undefined,
    outDir: DEFAULT_OUT_DIR,
    images: [],
    mask: undefined,
    size: undefined,
    quality: undefined,
    background: undefined,
    outputFormat: undefined,
    responseFormat: undefined,
    n: undefined,
    baseUrl: undefined,
    apiKey: undefined,
    overwrite: false,
    dryRun: false,
  };

  const takeValue = (flag, inlineValue) => {
    if (inlineValue !== undefined) {
      return inlineValue;
    }
    if (index + 1 >= argv.length) {
      throw new Error(`参数 ${flag} 缺少值。`);
    }
    index += 1;
    return argv[index];
  };

  for (; index < argv.length; index += 1) {
    const raw = argv[index];
    if (raw === "-h" || raw === "--help") {
      options.help = true;
      return options;
    }

    let flag = raw;
    let inlineValue;
    if (raw.startsWith("--")) {
      const eqIdx = raw.indexOf("=");
      if (eqIdx !== -1) {
        flag = raw.slice(0, eqIdx);
        inlineValue = raw.slice(eqIdx + 1);
      }
    }

    switch (flag) {
      case "-p":
      case "--prompt":
        options.prompt = takeValue(flag, inlineValue);
        break;
      case "--prompt-file":
        options.promptFile = takeValue(flag, inlineValue);
        break;
      case "-m":
      case "--model":
        options.model = takeValue(flag, inlineValue).trim();
        break;
      case "-o":
      case "--out":
        options.out = takeValue(flag, inlineValue);
        break;
      case "--out-dir":
        options.outDir = takeValue(flag, inlineValue);
        break;
      case "-i":
      case "--image":
        options.images.push(takeValue(flag, inlineValue));
        break;
      case "--mask":
        options.mask = takeValue(flag, inlineValue);
        break;
      case "--size":
        options.size = takeValue(flag, inlineValue).trim();
        break;
      case "--quality":
        options.quality = takeValue(flag, inlineValue).trim();
        break;
      case "--background":
        options.background = takeValue(flag, inlineValue).trim();
        break;
      case "--output-format":
      case "--format": {
        const fmt = takeValue(flag, inlineValue).trim().toLowerCase();
        options.outputFormat = fmt === "jpg" ? "jpeg" : fmt;
        break;
      }
      case "--response-format":
        options.responseFormat = takeValue(flag, inlineValue)
          .trim()
          .toLowerCase();
        break;
      case "--n": {
        const rawN = takeValue(flag, inlineValue).trim();
        const parsedN = Number.parseInt(rawN, 10);
        if (
          !Number.isInteger(parsedN) ||
          String(parsedN) !== rawN ||
          parsedN < 1 ||
          parsedN > 10
        ) {
          throw new Error(`--n 必须为 1 到 10 之间的整数，收到 "${rawN}"。`);
        }
        options.n = parsedN;
        break;
      }
      case "--base-url":
        options.baseUrl = takeValue(flag, inlineValue);
        break;
      case "--api-key":
        options.apiKey = takeValue(flag, inlineValue);
        break;
      case "--overwrite":
        if (inlineValue !== undefined) {
          throw new Error(`参数 ${flag} 不接受值。`);
        }
        options.overwrite = true;
        break;
      case "--dry-run":
        if (inlineValue !== undefined) {
          throw new Error(`参数 ${flag} 不接受值。`);
        }
        options.dryRun = true;
        break;
      default:
        throw new Error(`未知参数 "${flag}"。使用 --help 查看可用参数。`);
    }
  }

  return options;
}

function stripTomlComment(line) {
  let quote = null;
  let escaped = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote === '"') {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        quote = null;
      }
      continue;
    }
    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "#") {
      return line.slice(0, i);
    }
  }
  return line;
}

function parseTomlKeySegments(raw) {
  const segments = [];
  let i = 0;
  const len = raw.length;
  while (i < len) {
    while (i < len && /\s/.test(raw[i])) i += 1;
    if (i >= len) break;
    const ch = raw[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      let val = "";
      let closed = false;
      while (i < len) {
        const cur = raw[i];
        if (quote === '"' && cur === "\\") {
          if (i + 1 < len) {
            val += raw[i + 1];
            i += 2;
            continue;
          }
        }
        if (cur === quote) {
          closed = true;
          i += 1;
          break;
        }
        val += cur;
        i += 1;
      }
      if (!closed) return null;
      segments.push(val);
    } else {
      let val = "";
      while (i < len && raw[i] !== "." && !/\s/.test(raw[i])) {
        val += raw[i];
        i += 1;
      }
      if (!val) return null;
      segments.push(val);
    }
    while (i < len && /\s/.test(raw[i])) i += 1;
    if (i < len) {
      if (raw[i] !== ".") return null;
      i += 1;
    }
  }
  return segments;
}

function findUnquotedEquals(line) {
  let quote = null;
  let escaped = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote === '"') {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        quote = null;
      }
      continue;
    }
    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "=") {
      return i;
    }
  }
  return -1;
}

function parseTomlStringValue(rawValue) {
  const trimmed = rawValue.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    let out = "";
    for (let i = 1; i < trimmed.length - 1; i += 1) {
      const ch = trimmed[i];
      if (ch !== "\\") {
        out += ch;
        continue;
      }
      if (i + 1 >= trimmed.length - 1) break;
      const esc = trimmed[i + 1];
      i += 1;
      switch (esc) {
        case '"':
          out += '"';
          break;
        case "\\":
          out += "\\";
          break;
        case "n":
          out += "\n";
          break;
        case "r":
          out += "\r";
          break;
        case "t":
          out += "\t";
          break;
        case "b":
          out += "\b";
          break;
        case "f":
          out += "\f";
          break;
        case "u": {
          const hex = trimmed.slice(i + 1, i + 5);
          if (/^[0-9a-fA-F]{4}$/.test(hex)) {
            out += String.fromCodePoint(Number.parseInt(hex, 16));
            i += 4;
          }
          break;
        }
        case "U": {
          const hex = trimmed.slice(i + 1, i + 9);
          if (/^[0-9a-fA-F]{8}$/.test(hex)) {
            out += String.fromCodePoint(Number.parseInt(hex, 16));
            i += 8;
          }
          break;
        }
        default:
          out += esc;
          break;
      }
    }
    return out;
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1);
  }
  return null;
}

function parseCodexConfigToml(content) {
  const cleanContent = content.replace(/^\uFEFF/, "");
  const topLevel = {};
  const modelProviders = Object.create(null);
  let currentSection = [];
  let multilineDelim = null;
  let bracketDepth = 0;

  const lines = cleanContent.split(/\r?\n/);
  for (const rawLine of lines) {
    if (multilineDelim) {
      if (rawLine.includes(multilineDelim)) {
        multilineDelim = null;
      }
      continue;
    }

    const stripped = stripTomlComment(rawLine).trim();
    if (!stripped) continue;

    if (bracketDepth > 0) {
      for (const ch of stripped) {
        if (ch === "[") bracketDepth += 1;
        else if (ch === "]") bracketDepth -= 1;
      }
      continue;
    }

    if (stripped.startsWith("[[") && stripped.endsWith("]]")) {
      const inner = stripped.slice(2, -2).trim();
      const segs = parseTomlKeySegments(inner);
      if (segs) currentSection = segs;
      continue;
    }

    if (stripped.startsWith("[") && stripped.endsWith("]")) {
      const inner = stripped.slice(1, -1).trim();
      const segs = parseTomlKeySegments(inner);
      if (segs) currentSection = segs;
      continue;
    }

    const eqIdx = findUnquotedEquals(stripped);
    if (eqIdx === -1) continue;

    const keyPart = stripped.slice(0, eqIdx).trim();
    const valPart = stripped.slice(eqIdx + 1).trim();
    if (valPart.startsWith('"""') && !valPart.slice(3).includes('"""')) {
      multilineDelim = '"""';
      continue;
    }
    if (valPart.startsWith("'''") && !valPart.slice(3).includes("'''")) {
      multilineDelim = "'''";
      continue;
    }
    if (valPart.startsWith("[") && !valPart.endsWith("]")) {
      for (const ch of valPart) {
        if (ch === "[") bracketDepth += 1;
        else if (ch === "]") bracketDepth -= 1;
      }
      continue;
    }

    const keySegs = parseTomlKeySegments(keyPart);
    const val = parseTomlStringValue(valPart);
    if (!keySegs || keySegs.length === 0 || val === null) continue;

    const fullPath = [...currentSection, ...keySegs];
    if (fullPath.length === 1) {
      topLevel[fullPath[0]] = val;
    } else if (fullPath.length === 3 && fullPath[0] === "model_providers") {
      const providerId = fullPath[1];
      if (!modelProviders[providerId]) {
        modelProviders[providerId] = Object.create(null);
      }
      modelProviders[providerId][fullPath[2]] = val;
    }
  }

  return { topLevel, modelProviders };
}

function getCodexHome() {
  const envHome = process.env.CODEX_HOME?.trim();
  if (envHome) return path.resolve(envHome);
  return path.join(os.homedir(), ".codex");
}

function readCodexLocalConfig() {
  const codexHome = getCodexHome();
  const configPath = path.join(codexHome, "config.toml");
  const authPath = path.join(codexHome, "auth.json");
  const builtinConfigPath = path.join(
    codexHome,
    BUILTIN_SKILLS_CONFIG_FILENAME,
  );

  let parsedConfig = { topLevel: {}, modelProviders: {} };
  if (fs.existsSync(configPath)) {
    const raw = fs.readFileSync(configPath, "utf8");
    parsedConfig = parseCodexConfigToml(raw);
  }

  let authOpenAiKey = "";
  if (fs.existsSync(authPath)) {
    try {
      const authJson = JSON.parse(fs.readFileSync(authPath, "utf8"));
      if (typeof authJson?.OPENAI_API_KEY === "string") {
        authOpenAiKey = authJson.OPENAI_API_KEY.trim();
      }
    } catch {
      // Ignore malformed optional auth.json; explicit checks handle missing key later.
    }
  }

  let configuredModel = "";
  if (fs.existsSync(builtinConfigPath)) {
    try {
      const builtinJson = JSON.parse(
        fs.readFileSync(builtinConfigPath, "utf8"),
      );
      if (typeof builtinJson?.[BUILTIN_SKILL_ID]?.model === "string") {
        configuredModel = builtinJson[BUILTIN_SKILL_ID].model.trim();
      }
    } catch {
      // Ignore malformed optional oioi-builtin-skills.json and fall back to default model.
    }
  }

  const activeProviderId =
    typeof parsedConfig.topLevel.model_provider === "string"
      ? parsedConfig.topLevel.model_provider.trim()
      : "";
  const activeProvider = activeProviderId
    ? (parsedConfig.modelProviders[activeProviderId] ?? null)
    : null;

  return {
    codexHome,
    configPath,
    authPath,
    activeProviderId,
    activeProvider,
    topBaseUrl:
      typeof parsedConfig.topLevel.base_url === "string"
        ? parsedConfig.topLevel.base_url.trim()
        : "",
    authOpenAiKey,
    configuredModel,
  };
}

function isLoopbackHost(hostname) {
  const lower = String(hostname || "").toLowerCase();
  return (
    lower === "127.0.0.1" ||
    lower === "localhost" ||
    lower === "::1" ||
    lower === "[::1]"
  );
}

function buildImagesEndpoint(rawBaseUrl, command) {
  let parsed;
  try {
    parsed = new URL(rawBaseUrl.trim());
  } catch {
    throw new Error(
      `无效的 base_url: "${rawBaseUrl}"，请检查 Codex 配置或 --base-url 参数。`,
    );
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `不支持的协议 "${parsed.protocol}"，仅支持 http:// 或 https://。`,
    );
  }

  let basePath = parsed.pathname.replace(/\/+$/, "");
  for (const suffix of [
    "/responses/compact",
    "/responses",
    "/chat/completions",
    "/images/generations",
    "/images/edits",
  ]) {
    if (basePath.endsWith(suffix)) {
      basePath = basePath.slice(0, -suffix.length);
      break;
    }
  }
  basePath = basePath.replace(/\/+$/, "");
  if (!basePath) {
    basePath = "/v1";
  }

  const leaf = command === "edit" ? "/images/edits" : "/images/generations";
  parsed.pathname = `${basePath}${leaf}`;
  return {
    endpoint: parsed.toString(),
    hostname: parsed.hostname,
  };
}

function resolveConnection(options) {
  const local = readCodexLocalConfig();

  const rawBaseUrl =
    options.baseUrl?.trim() ||
    process.env.OIOI_IMAGE_BASE_URL?.trim() ||
    local.activeProvider?.base_url?.trim() ||
    local.topBaseUrl ||
    process.env.OPENAI_BASE_URL?.trim() ||
    "";

  if (!rawBaseUrl) {
    throw new Error(
      `未在 ${local.configPath} 中找到有效 base_url。请先在 OiOi-Codex 同步账号配置，或通过 --base-url 指定接口地址。`,
    );
  }

  const { endpoint, hostname } = buildImagesEndpoint(
    rawBaseUrl,
    options.command,
  );
  const loopback = isLoopbackHost(hostname);

  const envKeyName = local.activeProvider?.env_key?.trim() || "";
  const envKeyValue = envKeyName ? process.env[envKeyName]?.trim() || "" : "";

  let apiKey =
    options.apiKey?.trim() ||
    local.activeProvider?.experimental_bearer_token?.trim() ||
    envKeyValue ||
    local.authOpenAiKey ||
    process.env.OPENAI_API_KEY?.trim() ||
    "";

  if (!apiKey && loopback) {
    apiKey = "PROXY_MANAGED";
  }

  if (!apiKey) {
    throw new Error(
      `未在 ${local.authPath} 中找到 OPENAI_API_KEY。请先在 OiOi-Codex 完成登录并同步配置，或设置环境变量后重试。`,
    );
  }

  const model =
    options.model?.trim() ||
    process.env.OIOI_IMAGE_MODEL?.trim() ||
    local.configuredModel ||
    DEFAULT_MODEL;

  return {
    endpoint,
    apiKey,
    loopback,
    model,
  };
}

function sanitizeSecretText(text, apiKey) {
  const raw = String(text ?? "");
  if (!apiKey || apiKey === "PROXY_MANAGED") {
    return raw;
  }
  return raw.split(apiKey).join("[REDACTED]");
}

function detectImageFormatFromBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return null;
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "png";
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "jpeg";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

function formatToExtension(format) {
  if (format === "jpeg") return "jpg";
  if (format === "webp") return "webp";
  return "png";
}

function inferInputImageMime(filePath, buf) {
  const detected = detectImageFormatFromBuffer(buf);
  if (detected === "png") return "image/png";
  if (detected === "jpeg") return "image/jpeg";
  if (detected === "webp") return "image/webp";

  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  return "application/octet-stream";
}

function readInputFile(filePath, label) {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`${label}文件不存在: ${filePath}`);
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) {
    throw new Error(`${label}路径不是普通文件: ${filePath}`);
  }
  const buffer = fs.readFileSync(resolved);
  return {
    resolvedPath: resolved,
    filename: path.basename(resolved),
    buffer,
    mimeType: inferInputImageMime(resolved, buffer),
  };
}

function resolveUniqueFilePath(desiredPath, overwrite) {
  if (overwrite || !fs.existsSync(desiredPath)) {
    return desiredPath;
  }
  const parsed = path.parse(desiredPath);
  let counter = 2;
  while (true) {
    const candidate = path.join(
      parsed.dir,
      `${parsed.name}-${counter}${parsed.ext}`,
    );
    if (!fs.existsSync(candidate)) {
      return candidate;
    }
    counter += 1;
  }
}

function resolveOutputPath({
  out,
  outDir,
  index,
  total,
  detectedFormat,
  fallbackFormat,
  overwrite,
  runStamp,
}) {
  const ext = `.${formatToExtension(detectedFormat || fallbackFormat || "png")}`;

  if (out) {
    const resolvedOut = path.resolve(out);
    const parsed = path.parse(resolvedOut);
    const chosenExt = parsed.ext || ext;
    const baseTarget =
      total > 1
        ? path.join(parsed.dir, `${parsed.name}-${index + 1}${chosenExt}`)
        : path.join(parsed.dir, `${parsed.name}${chosenExt}`);
    return resolveUniqueFilePath(baseTarget, overwrite);
  }

  const resolvedDir = path.resolve(outDir || DEFAULT_OUT_DIR);
  const fileName =
    total > 1
      ? `chatgpt-image-${runStamp}-${index + 1}${ext}`
      : `chatgpt-image-${runStamp}${ext}`;
  return resolveUniqueFilePath(path.join(resolvedDir, fileName), overwrite);
}

function buildRunTimestamp() {
  const now = new Date();
  const pad = (v) => String(v).padStart(2, "0");
  const stamp = [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    "-",
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
  ].join("");
  const rand = crypto.randomBytes(2).toString("hex");
  return `${stamp}-${rand}`;
}

function decodeBase64Payload(raw) {
  const cleaned = String(raw)
    .trim()
    .replace(/^data:image\/[^;]+;base64,/i, "");
  return Buffer.from(cleaned, "base64");
}

function decodeDataUrl(url) {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+)?;base64,(.+)$/is.exec(
    url.trim(),
  );
  if (!match) {
    throw new Error("不支持的 data URL 格式，仅支持 base64 编码的图像。");
  }
  return Buffer.from(match[2], "base64");
}

async function resolveImageBytes(item) {
  if (typeof item?.b64_json === "string" && item.b64_json.trim()) {
    return decodeBase64Payload(item.b64_json);
  }
  if (typeof item?.url === "string" && item.url.trim()) {
    const url = item.url.trim();
    if (url.startsWith("data:")) {
      return decodeDataUrl(url);
    }
    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch {
      throw new Error(`服务端返回了无效的图片 URL: ${url}`);
    }
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      throw new Error(
        `拒绝下载非 http/https 协议的图片 URL: ${parsedUrl.protocol}`,
      );
    }
    const imgResponse = await fetch(parsedUrl.toString(), {
      method: "GET",
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (!imgResponse.ok) {
      throw new Error(
        `下载生成图片失败（HTTP ${imgResponse.status}）: ${parsedUrl.toString()}`,
      );
    }
    const arr = await imgResponse.arrayBuffer();
    return Buffer.from(arr);
  }
  throw new Error("响应条目既不包含 b64_json，也不包含 url。");
}

function collectOptionalFields(options) {
  const optional = {};
  if (options.n !== undefined) optional.n = options.n;
  if (options.size) optional.size = options.size;
  if (options.quality) optional.quality = options.quality;
  if (options.background) optional.background = options.background;
  if (options.outputFormat) optional.output_format = options.outputFormat;
  if (options.responseFormat) optional.response_format = options.responseFormat;
  return optional;
}

function formatHttpError(status, rawText, apiKey) {
  const safeText = sanitizeSecretText(rawText, apiKey).trim();
  let detail = safeText;
  if (safeText) {
    try {
      const parsed = JSON.parse(safeText);
      const msg = parsed?.error?.message || parsed?.message;
      if (typeof msg === "string" && msg.trim()) {
        detail = sanitizeSecretText(msg.trim(), apiKey);
      }
    } catch {
      // Keep raw text snippet
    }
  }
  const clipped = detail.length > 600 ? `${detail.slice(0, 600)}...` : detail;
  return clipped
    ? `生图接口返回 HTTP ${status}: ${clipped}`
    : `生图接口返回 HTTP ${status}。`;
}

async function main() {
  const options = parseCliArgs(process.argv.slice(2));
  if (options.help) {
    printUsage();
    return;
  }

  if (options.model !== undefined && !options.model) {
    throw new Error("--model 不能为空。");
  }
  if (options.outputFormat && !VALID_OUTPUT_FORMATS.has(options.outputFormat)) {
    throw new Error(
      `--output-format 仅支持 png、jpeg 或 webp，收到 "${options.outputFormat}"。`,
    );
  }
  if (
    options.responseFormat &&
    !VALID_RESPONSE_FORMATS.has(options.responseFormat)
  ) {
    throw new Error(
      `--response-format 仅支持 b64_json 或 url，收到 "${options.responseFormat}"。`,
    );
  }
  if (options.prompt !== undefined && options.promptFile !== undefined) {
    throw new Error("请勿同时传入 --prompt 和 --prompt-file，请仅保留其一。");
  }

  let prompt = options.prompt;
  if (options.promptFile !== undefined) {
    const resolvedPromptPath = path.resolve(options.promptFile);
    if (
      !fs.existsSync(resolvedPromptPath) ||
      !fs.statSync(resolvedPromptPath).isFile()
    ) {
      throw new Error(`提示词文件不存在或不可读取: ${options.promptFile}`);
    }
    prompt = fs.readFileSync(resolvedPromptPath, "utf8");
  }
  if (!prompt || !prompt.trim()) {
    throw new Error("缺少有效的 --prompt（或 --prompt-file）内容。");
  }
  prompt = prompt.trim();

  if (
    options.command === "generate" &&
    (options.images.length > 0 || options.mask)
  ) {
    throw new Error(
      "带 --image 或 --mask 进行改图/修图时，请改用 edit 子命令。",
    );
  }
  if (options.command === "edit" && options.images.length === 0) {
    throw new Error("edit 子命令至少需要传入一个 --image <path>。");
  }

  const inputImages =
    options.command === "edit"
      ? options.images.map((filePath, idx) =>
          readInputFile(filePath, `第 ${idx + 1} 张输入图片`),
        )
      : [];
  const inputMask = options.mask ? readInputFile(options.mask, "遮罩") : null;

  const {
    endpoint,
    apiKey,
    loopback,
    model: resolvedModel,
  } = resolveConnection(options);
  const optionalFields = collectOptionalFields(options);

  if (options.dryRun) {
    const summary = {
      ok: true,
      dryRun: true,
      command: options.command,
      endpoint,
      model: resolvedModel,
      contentType:
        options.command === "edit" ? "multipart/form-data" : "application/json",
      fields: {
        model: resolvedModel,
        prompt,
        ...optionalFields,
      },
      images: inputImages.map((img) => ({
        path: img.resolvedPath,
        mimeType: img.mimeType,
        bytes: img.buffer.length,
      })),
      mask: inputMask
        ? {
            path: inputMask.resolvedPath,
            mimeType: inputMask.mimeType,
            bytes: inputMask.buffer.length,
          }
        : null,
      outputTarget: options.out
        ? path.resolve(options.out)
        : path.resolve(options.outDir || DEFAULT_OUT_DIR),
    };
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    return;
  }

  const headers = {
    Accept: "application/json",
    Authorization: `Bearer ${apiKey}`,
    "User-Agent": USER_AGENT,
  };

  let body;
  if (options.command === "edit") {
    const form = new FormData();
    form.append("model", resolvedModel);
    form.append("prompt", prompt);
    const imageField = inputImages.length > 1 ? "image[]" : "image";
    for (const img of inputImages) {
      form.append(
        imageField,
        new Blob([img.buffer], { type: img.mimeType }),
        img.filename,
      );
    }
    if (inputMask) {
      form.append(
        "mask",
        new Blob([inputMask.buffer], { type: inputMask.mimeType }),
        inputMask.filename,
      );
    }
    for (const [k, v] of Object.entries(optionalFields)) {
      form.append(k, String(v));
    }
    body = form;
  } else {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify({
      model: resolvedModel,
      prompt,
      ...optionalFields,
    });
  }

  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    const errCode = err?.cause?.code || err?.code || "";
    const msg = sanitizeSecretText(err?.message || String(err), apiKey);
    const sandboxBlockedCodes = new Set([
      "EPERM",
      "EACCES",
      "ENOTFOUND",
      "EAI_AGAIN",
      "ENETUNREACH",
      "EHOSTUNREACH",
    ]);
    if (
      loopback &&
      (errCode === "ECONNREFUSED" || msg.includes("ECONNREFUSED"))
    ) {
      throw new Error(
        `本地代理连接被拒绝（${endpoint}）：请确保 OiOi-Codex 主程序正在运行且“接入更多模型”本地代理已开启，或优先改用内置 oioi_image MCP 工具生图。`,
      );
    }
    if (sandboxBlockedCodes.has(errCode) || msg.includes("fetch failed")) {
      throw new Error(
        `命令沙盒网络受限，无法直连生图接口（${endpoint}，${errCode || "fetch failed"}: ${msg}）。请优先直接调用内置 oioi_image MCP 工具（generate_image / edit_image），无需触发联网权限弹窗。`,
      );
    }
    throw new Error(`请求生图接口失败: ${msg}`);
  }

  const rawResponseText = await response.text();
  if (!response.ok) {
    throw new Error(formatHttpError(response.status, rawResponseText, apiKey));
  }

  let payload;
  try {
    payload = JSON.parse(rawResponseText);
  } catch {
    throw new Error("生图接口返回了非 JSON 响应，无法解析图像数据。");
  }

  const dataItems = Array.isArray(payload?.data) ? payload.data : [];
  if (dataItems.length === 0) {
    throw new Error("生图接口成功响应但未返回任何图像 data 条目。");
  }

  const runStamp = buildRunTimestamp();
  const savedFiles = [];
  const revisedPrompts = [];

  for (let i = 0; i < dataItems.length; i += 1) {
    const item = dataItems[i];
    if (
      typeof item?.revised_prompt === "string" &&
      item.revised_prompt.trim()
    ) {
      revisedPrompts.push(item.revised_prompt.trim());
    }
    const imageBytes = await resolveImageBytes(item);
    const detectedFormat = detectImageFormatFromBuffer(imageBytes);
    const fallbackFormat = options.outputFormat || "png";
    const finalFormat = detectedFormat || fallbackFormat;
    const outPath = resolveOutputPath({
      out: options.out,
      outDir: options.outDir,
      index: i,
      total: dataItems.length,
      detectedFormat,
      fallbackFormat,
      overwrite: options.overwrite,
      runStamp,
    });
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, imageBytes);
    savedFiles.push({
      path: outPath,
      format: formatToExtension(finalFormat),
      bytes: imageBytes.length,
    });
  }

  const result = {
    ok: true,
    command: options.command,
    model: resolvedModel,
    endpoint,
    files: savedFiles,
    revisedPrompts,
  };
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Error: ${message}\n`);
  process.exit(1);
});
