#!/usr/bin/env node

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const DEFAULT_R2_PUBLIC_BASE =
  "https://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev";
export const OFFICIAL_DOWNLOAD_URL = "https://chatgpt.com/download";
export const MACOS_APPCAST_URL =
  "https://persistent.oaistatic.com/codex-app-prod/appcast.xml";
export const MACOS_DMG_URL =
  "https://persistent.oaistatic.com/codex-app-prod/Codex.dmg";
export const WINDOWS_UPDATE_URL =
  "https://persistent.oaistatic.com/codex-app-prod/windows-store-update.json";
export const WINDOWS_X64_MSIX_URL =
  "https://persistent.oaistatic.com/codex-app-prod/ChatGPT-x64.msix";
export const WINDOWS_ARM64_MSIX_URL =
  "https://persistent.oaistatic.com/codex-app-prod/ChatGPT-arm64.msix";

export const R2_KEY_PREFIX = "releases/chatgpt-desktop";
export const DEFAULT_MIN_INSTALLER_BYTES = 20 * 1024 * 1024;
export const MAX_INSTALLER_BYTES = 2 * 1024 * 1024 * 1024;

export const PLATFORM_SPECS = {
  "macos-arm64": {
    key: "macos-arm64",
    kind: "dmg",
    filename: "ChatGPT-macos-arm64.dmg",
    contentType: "application/x-apple-diskimage",
    defaultUrl: MACOS_DMG_URL,
  },
  "windows-x64": {
    key: "windows-x64",
    kind: "msix",
    expectedArch: "x64",
    filename: "ChatGPT-windows-x64.msix",
    contentType: "application/vnd.ms-appx",
    defaultUrl: WINDOWS_X64_MSIX_URL,
  },
  "windows-arm64": {
    key: "windows-arm64",
    kind: "msix",
    expectedArch: "arm64",
    filename: "ChatGPT-windows-arm64.msix",
    contentType: "application/vnd.ms-appx",
    defaultUrl: WINDOWS_ARM64_MSIX_URL,
  },
};

export function normalizeR2Endpoint(rawEndpoint, bucket) {
  const cleaned = String(rawEndpoint || "")
    .trim()
    .replace(/\/+$/, "");
  const cleanBucket = String(bucket || "").trim();
  if (cleanBucket && cleaned.endsWith(`/${cleanBucket}`)) {
    return cleaned.slice(0, -(cleanBucket.length + 1));
  }
  return cleaned;
}

export function isValidSha256Hex(value) {
  return typeof value === "string" && /^[0-9a-f]{64}$/i.test(value.trim());
}

function extractXmlTag(block, tagName) {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = block.match(
    new RegExp(`<${escaped}[^>]*>([\\s\\S]*?)<\\/${escaped}>`, "i"),
  );
  if (!match) return "";
  return match[1].replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, "$1").trim();
}

export function parseAppcastXml(xml) {
  const text = String(xml || "");
  const itemMatch = text.match(/<item\b[^>]*>([\s\S]*?)<\/item>/i);
  if (!itemMatch) {
    throw new Error("Invalid Sparkle appcast XML: missing <item> element");
  }
  const item = itemMatch[1];
  const shortVersionString = extractXmlTag(item, "sparkle:shortVersionString");
  const buildVersion = extractXmlTag(item, "sparkle:version");
  const minOs = extractXmlTag(item, "sparkle:minimumSystemVersion");
  const hardwareRequirements = extractXmlTag(
    item,
    "sparkle:hardwareRequirements",
  );
  const pubDate = extractXmlTag(item, "pubDate");
  if (!shortVersionString) {
    throw new Error(
      "Invalid Sparkle appcast XML: missing <sparkle:shortVersionString>",
    );
  }
  return {
    shortVersionString,
    buildVersion: buildVersion || null,
    minOs: minOs || null,
    hardwareRequirements: hardwareRequirements || null,
    pubDate: pubDate || null,
  };
}

export function parseWindowsStoreUpdateJson(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(String(jsonText || ""));
  } catch (err) {
    throw new Error(
      `Invalid windows-store-update.json: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const releaseVersion =
    typeof parsed?.releaseVersion === "string"
      ? parsed.releaseVersion.trim()
      : "";
  const buildVersion =
    typeof parsed?.buildVersion === "string" ? parsed.buildVersion.trim() : "";
  const packageIdentity =
    typeof parsed?.packageIdentity === "string"
      ? parsed.packageIdentity.trim()
      : "";
  const storeProductId =
    typeof parsed?.storeProductId === "string"
      ? parsed.storeProductId.trim()
      : "";
  if (!releaseVersion) {
    throw new Error(
      "Invalid windows-store-update.json: missing releaseVersion",
    );
  }
  return {
    releaseVersion,
    buildVersion: buildVersion || null,
    packageIdentity: packageIdentity || null,
    storeProductId: storeProductId || null,
  };
}

export function parseAppxManifestXml(xml) {
  const text = String(xml || "");
  const identityMatch = text.match(/<Identity\b([^>]*?)\/?>/i);
  if (!identityMatch) {
    throw new Error("Invalid AppxManifest.xml: missing <Identity> element");
  }
  const attrs = identityMatch[1];
  const readAttr = (name) => {
    const m = attrs.match(new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, "i"));
    return m ? m[1].trim() : "";
  };
  const name = readAttr("Name");
  const version = readAttr("Version");
  const processorArchitecture = readAttr("ProcessorArchitecture");
  if (!name || !version) {
    throw new Error(
      "Invalid AppxManifest.xml: <Identity> missing Name or Version",
    );
  }
  return {
    name,
    version,
    processorArchitecture: processorArchitecture || null,
  };
}

export function parseHttpHeaders(rawHeaders) {
  const text = String(rawHeaders || "").replace(/\r\n/g, "\n");
  const blocks = text
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter((b) => /^HTTP\//i.test(b));
  const lastBlock = blocks[blocks.length - 1] || "";
  if (!lastBlock) {
    return {
      statusCode: 0,
      etag: null,
      contentLength: null,
      lastModified: null,
      contentType: null,
    };
  }
  const lines = lastBlock.split("\n");
  const statusMatch = lines[0].match(/^HTTP\/[^\s]+\s+(\d{3})/i);
  const statusCode = statusMatch ? Number.parseInt(statusMatch[1], 10) : 0;

  let etag = null;
  let contentLength = null;
  let lastModified = null;
  let contentType = null;

  for (const line of lines.slice(1)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (!value) continue;
    switch (key) {
      case "etag":
        etag = value;
        break;
      case "content-length": {
        const parsed = Number.parseInt(value, 10);
        if (Number.isFinite(parsed) && parsed > 0) {
          contentLength = parsed;
        }
        break;
      }
      case "last-modified":
        lastModified = value;
        break;
      case "content-type":
        contentType = value;
        break;
      default:
        break;
    }
  }

  return {
    statusCode,
    etag,
    contentLength,
    lastModified,
    contentType,
  };
}

export function shouldSkipPlatformSync(existingEntry, probe, force = false) {
  if (force || !existingEntry || typeof existingEntry !== "object") {
    return false;
  }
  if (!isValidSha256Hex(existingEntry.sha256)) {
    return false;
  }
  if (
    typeof existingEntry.url !== "string" ||
    !existingEntry.url.startsWith("https://")
  ) {
    return false;
  }
  if (!existingEntry.upstreamEtag || !probe?.etag) {
    return false;
  }
  if (existingEntry.upstreamEtag !== probe.etag) {
    return false;
  }
  if (
    typeof existingEntry.version !== "string" ||
    existingEntry.version !== probe.version
  ) {
    return false;
  }
  if (
    probe.contentLength != null &&
    existingEntry.size !== probe.contentLength
  ) {
    return false;
  }
  return true;
}

export function validateInstallerBuffer(
  kind,
  headBytes,
  tailBytes,
  totalSize,
  expectedSize = null,
  options = {},
) {
  const minBytes = options.minBytes ?? DEFAULT_MIN_INSTALLER_BYTES;
  const maxBytes = options.maxBytes ?? MAX_INSTALLER_BYTES;

  if (!Number.isFinite(totalSize) || totalSize < minBytes) {
    throw new Error(
      `Installer size ${totalSize} is smaller than minimum ${minBytes} bytes`,
    );
  }
  if (totalSize > maxBytes) {
    throw new Error(
      `Installer size ${totalSize} exceeds maximum ${maxBytes} bytes`,
    );
  }
  if (expectedSize != null && totalSize !== expectedSize) {
    throw new Error(
      `Installer size mismatch: expected ${expectedSize} bytes, got ${totalSize} bytes`,
    );
  }

  const head = Buffer.isBuffer(headBytes) ? headBytes : Buffer.from(headBytes);
  const tail = Buffer.isBuffer(tailBytes) ? tailBytes : Buffer.from(tailBytes);

  if (head.length === 0) {
    throw new Error("Installer header buffer is empty");
  }
  // Reject HTML / XML error payloads masquerading as installers
  const trimmedHeadStart = head
    .toString("utf8", 0, Math.min(head.length, 16))
    .trimStart();
  if (trimmedHeadStart.startsWith("<")) {
    throw new Error(
      "Installer payload looks like HTML/XML rather than a binary",
    );
  }

  if (kind === "dmg") {
    if (tail.length < 4 || tail.toString("ascii", 0, 4) !== "koly") {
      throw new Error("Invalid DMG trailer: missing koly UDIF header");
    }
    return;
  }

  if (kind === "msix") {
    if (
      head.length < 4 ||
      head[0] !== 0x50 ||
      head[1] !== 0x4b ||
      head[2] !== 0x03 ||
      head[3] !== 0x04
    ) {
      throw new Error("Invalid MSIX/ZIP header: missing PK\\x03\\x04 magic");
    }
    return;
  }

  throw new Error(`Unsupported installer kind: ${kind}`);
}

export function buildManifest({
  existingManifest = null,
  updatedEntries = {},
  r2PublicBase = DEFAULT_R2_PUBLIC_BASE,
  nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
}) {
  const base = String(r2PublicBase || DEFAULT_R2_PUBLIC_BASE)
    .trim()
    .replace(/\/+$/, "");
  const existingPlatforms =
    existingManifest &&
    typeof existingManifest === "object" &&
    existingManifest.platforms &&
    typeof existingManifest.platforms === "object"
      ? existingManifest.platforms
      : {};

  const platforms = {};
  for (const key of Object.keys(PLATFORM_SPECS)) {
    if (updatedEntries[key]) {
      platforms[key] = updatedEntries[key];
    } else if (existingPlatforms[key]) {
      platforms[key] = existingPlatforms[key];
    }
  }
  for (const [key, entry] of Object.entries(updatedEntries)) {
    if (!platforms[key]) {
      platforms[key] = entry;
    }
  }

  return {
    schemaVersion: 1,
    updatedAt: nowIso,
    cdnBase: base,
    officialDownloadUrl: OFFICIAL_DOWNLOAD_URL,
    platforms,
  };
}

export function parseArgs(argv) {
  const allPlatforms = Object.keys(PLATFORM_SPECS);
  const opts = {
    r2PublicBase: (process.env.R2_PUBLIC_BASE || DEFAULT_R2_PUBLIC_BASE).trim(),
    platforms: allPlatforms,
    force: false,
    dryRun: false,
    upload: false,
    workDir: "",
    macosUrl: "",
    winX64Url: "",
    winArm64Url: "",
    versionOverride: "",
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for ${arg}`);
      }
      i += 1;
      return argv[i];
    };
    switch (arg) {
      case "--r2-public-base":
        opts.r2PublicBase = next().trim();
        break;
      case "--platforms": {
        const raw = next().trim();
        if (!raw || raw === "all") {
          opts.platforms = allPlatforms;
        } else {
          const list = raw
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
          for (const item of list) {
            if (!PLATFORM_SPECS[item]) {
              throw new Error(
                `Unsupported platform "${item}". Allowed: ${allPlatforms.join(", ")}`,
              );
            }
          }
          opts.platforms = [...new Set(list)];
        }
        break;
      }
      case "--force":
        opts.force = true;
        break;
      case "--dry-run":
        opts.dryRun = true;
        break;
      case "--upload":
        opts.upload = true;
        break;
      case "--work-dir":
        opts.workDir = next().trim();
        break;
      case "--macos-url":
        opts.macosUrl = next().trim();
        break;
      case "--win-x64-url":
        opts.winX64Url = next().trim();
        break;
      case "--win-arm64-url":
        opts.winArm64Url = next().trim();
        break;
      case "--version-override":
        opts.versionOverride = next().trim();
        break;
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }

  opts.r2PublicBase = opts.r2PublicBase.replace(/\/+$/, "");
  if (!opts.r2PublicBase.startsWith("https://")) {
    throw new Error("--r2-public-base must be an https:// URL");
  }
  return opts;
}

function curlText(url) {
  return execFileSync(
    "curl",
    [
      "-fsSL",
      "--retry",
      "3",
      "--connect-timeout",
      "15",
      "--max-time",
      "30",
      url,
    ],
    { encoding: "utf8", maxBuffer: 10 * 1024 * 1024 },
  );
}

function curlHead(url) {
  const raw = execFileSync(
    "curl",
    [
      "-fsSIL",
      "--retry",
      "3",
      "--connect-timeout",
      "15",
      "--max-time",
      "20",
      url,
    ],
    { encoding: "utf8" },
  );
  return parseHttpHeaders(raw);
}

function curlDownload(url, destPath) {
  execFileSync(
    "curl",
    [
      "-fsSL",
      "--retry",
      "3",
      "--retry-delay",
      "2",
      "--connect-timeout",
      "20",
      "--max-time",
      "600",
      "-o",
      destPath,
      url,
    ],
    { stdio: "inherit" },
  );
}

function fetchExistingManifest(r2PublicBase) {
  const url = `${r2PublicBase}/${R2_KEY_PREFIX}/manifest.json`;
  try {
    const body = execFileSync(
      "curl",
      ["-fsSL", "--connect-timeout", "10", "--max-time", "20", url],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    return JSON.parse(body);
  } catch {
    return null;
  }
}

function sha256FileStream(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function readHeadAndTail(filePath, headLen = 16, tailLen = 512) {
  const stat = fs.statSync(filePath);
  const totalSize = stat.size;
  const fd = fs.openSync(filePath, "r");
  try {
    const headSize = Math.min(headLen, totalSize);
    const headBuf = Buffer.alloc(headSize);
    if (headSize > 0) {
      fs.readSync(fd, headBuf, 0, headSize, 0);
    }

    const actualTailLen = Math.min(tailLen, totalSize);
    const tailOffset = Math.max(0, totalSize - actualTailLen);
    const tailBuf = Buffer.alloc(actualTailLen);
    if (actualTailLen > 0) {
      fs.readSync(fd, tailBuf, 0, actualTailLen, tailOffset);
    }

    return { totalSize, headBuf, tailBuf };
  } finally {
    fs.closeSync(fd);
  }
}

function readAppxManifestFromMsix(filePath) {
  const xml = execFileSync("unzip", ["-p", filePath, "AppxManifest.xml"], {
    encoding: "utf8",
    maxBuffer: 2 * 1024 * 1024,
  });
  return parseAppxManifestXml(xml);
}

function assertHttpsUrl(url, label) {
  if (!url || !url.startsWith("https://")) {
    throw new Error(`${label} must be an https:// URL: ${url}`);
  }
}

async function resolveTargetPlans(opts, existingManifest) {
  const needMac = opts.platforms.includes("macos-arm64");
  const needWin =
    opts.platforms.includes("windows-x64") ||
    opts.platforms.includes("windows-arm64");

  const macFeed =
    needMac && !opts.versionOverride
      ? parseAppcastXml(curlText(MACOS_APPCAST_URL))
      : null;
  const winFeed =
    needWin && !opts.versionOverride
      ? parseWindowsStoreUpdateJson(curlText(WINDOWS_UPDATE_URL))
      : null;

  const urlOverrides = {
    "macos-arm64": opts.macosUrl,
    "windows-x64": opts.winX64Url,
    "windows-arm64": opts.winArm64Url,
  };

  const plans = [];
  for (const key of opts.platforms) {
    const spec = PLATFORM_SPECS[key];
    const sourceUrl = urlOverrides[key] || spec.defaultUrl;
    assertHttpsUrl(sourceUrl, `Source URL for ${key}`);

    const headers = curlHead(sourceUrl);
    if (headers.statusCode !== 200) {
      throw new Error(`HEAD ${sourceUrl} returned HTTP ${headers.statusCode}`);
    }

    const version =
      opts.versionOverride ||
      (key === "macos-arm64"
        ? macFeed.shortVersionString
        : winFeed.releaseVersion);
    const minOs = key === "macos-arm64" ? macFeed?.minOs || "13.0" : null;
    const probe = {
      version,
      etag: headers.etag,
      contentLength: headers.contentLength,
      lastModified: headers.lastModified,
      contentType: headers.contentType || spec.contentType,
    };

    const existingEntry = existingManifest?.platforms?.[key] || null;
    const skip = shouldSkipPlatformSync(existingEntry, probe, opts.force);

    plans.push({
      spec,
      sourceUrl,
      version,
      minOs,
      probe,
      existingEntry,
      skip,
    });
  }
  return plans;
}

export async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const existingManifest = fetchExistingManifest(opts.r2PublicBase);
  const plans = await resolveTargetPlans(opts, existingManifest);

  for (const plan of plans) {
    const sizeMb = plan.probe.contentLength
      ? `${(plan.probe.contentLength / (1024 * 1024)).toFixed(1)} MB`
      : "unknown size";
    const statusLabel = plan.skip ? "SKIP (up-to-date)" : "SYNC";
    console.log(
      `[${plan.spec.key}] ${statusLabel} | version=${plan.version} | size=${sizeMb} | etag=${plan.probe.etag || "none"} | source=${plan.sourceUrl}`,
    );
  }

  const toSync = plans.filter((p) => !p.skip);
  if (toSync.length === 0) {
    console.log("All selected platforms are already up to date on R2.");
    return;
  }

  if (opts.dryRun) {
    console.log(
      `Dry run complete: ${toSync.length} platform(s) would be downloaded and synced.`,
    );
    return;
  }

  const workDir = opts.workDir
    ? path.resolve(opts.workDir)
    : fs.mkdtempSync(path.join(os.tmpdir(), "oioi-chatgpt-r2-"));
  fs.mkdirSync(workDir, { recursive: true });
  const shouldCleanupWorkDir = !opts.workDir;

  try {
    const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
    const updatedEntries = {};
    const binariesToUpload = [];

    for (const plan of toSync) {
      const { spec, sourceUrl, version, minOs, probe } = plan;
      const localPath = path.join(workDir, spec.filename);
      console.log(`Downloading ${spec.key} from ${sourceUrl} -> ${localPath}`);
      curlDownload(sourceUrl, localPath);

      const { totalSize, headBuf, tailBuf } = readHeadAndTail(localPath);
      validateInstallerBuffer(
        spec.kind,
        headBuf,
        tailBuf,
        totalSize,
        probe.contentLength,
      );

      if (spec.kind === "msix") {
        const identity = readAppxManifestFromMsix(localPath);
        if (!identity.name.startsWith("OpenAI.")) {
          throw new Error(
            `Unexpected MSIX package identity "${identity.name}" for ${spec.key}`,
          );
        }
        if (
          spec.expectedArch &&
          identity.processorArchitecture &&
          identity.processorArchitecture.toLowerCase() !== spec.expectedArch
        ) {
          throw new Error(
            `MSIX architecture mismatch for ${spec.key}: expected ${spec.expectedArch}, got ${identity.processorArchitecture}`,
          );
        }
        console.log(
          `[${spec.key}] Verified AppxManifest identity=${identity.name} manifestVersion=${identity.version} arch=${identity.processorArchitecture}`,
        );
      }

      const sha256 = await sha256FileStream(localPath);
      const r2Key = `${R2_KEY_PREFIX}/${encodeURIComponent(version)}/${encodeURIComponent(spec.filename)}`;
      const entry = {
        version,
        filename: spec.filename,
        url: `${opts.r2PublicBase}/${r2Key}`,
        size: totalSize,
        sha256,
        contentType: spec.contentType,
        ...(minOs ? { minOs } : {}),
        ...(probe.etag ? { upstreamEtag: probe.etag } : {}),
        ...(probe.lastModified
          ? { upstreamLastModified: probe.lastModified }
          : {}),
        updatedAt: nowIso,
      };

      updatedEntries[spec.key] = entry;
      binariesToUpload.push({
        spec,
        version,
        localPath,
        r2Path: `${R2_KEY_PREFIX}/${version}/${spec.filename}`,
      });
      console.log(`[${spec.key}] Verified size=${totalSize} sha256=${sha256}`);
    }

    const nextManifest = buildManifest({
      existingManifest,
      updatedEntries,
      r2PublicBase: opts.r2PublicBase,
      nowIso,
    });
    const manifestPath = path.join(workDir, "manifest.json");
    fs.writeFileSync(
      manifestPath,
      `${JSON.stringify(nextManifest, null, 2)}\n`,
    );

    if (!opts.upload) {
      console.log(
        `Prepared ${binariesToUpload.length} verified package(s) and manifest in ${workDir} (pass --upload to push to R2).`,
      );
      return;
    }

    const bucket = (process.env.R2_BUCKET || "").trim();
    const endpoint = normalizeR2Endpoint(process.env.R2_ENDPOINT, bucket);
    const accessKeyId = (process.env.R2_ACCESS_KEY_ID || "").trim();
    const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || "").trim();
    if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
      throw new Error(
        "R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY are required when --upload is set.",
      );
    }

    const awsEnv = {
      ...process.env,
      AWS_ACCESS_KEY_ID: accessKeyId,
      AWS_SECRET_ACCESS_KEY: secretAccessKey,
      AWS_DEFAULT_REGION: "auto",
      AWS_REQUEST_CHECKSUM_CALCULATION: "when_required",
      AWS_RESPONSE_CHECKSUM_VALIDATION: "when_required",
    };

    const s3Cp = (src, dest, extraArgs = []) => {
      execFileSync(
        "aws",
        ["s3", "cp", src, dest, "--endpoint-url", endpoint, ...extraArgs],
        { env: awsEnv, stdio: "inherit" },
      );
    };

    for (const item of binariesToUpload) {
      s3Cp(item.localPath, `s3://${bucket}/${item.r2Path}`, [
        "--content-type",
        item.spec.contentType,
        "--cache-control",
        "public, max-age=31536000, immutable",
      ]);
    }

    s3Cp(manifestPath, `s3://${bucket}/${R2_KEY_PREFIX}/manifest.json`, [
      "--content-type",
      "application/json; charset=utf-8",
      "--cache-control",
      "public, max-age=300, must-revalidate",
    ]);

    console.log(
      `Uploaded ${binariesToUpload.length} ChatGPT installer(s) and updated s3://${bucket}/${R2_KEY_PREFIX}/manifest.json.`,
    );
  } finally {
    if (shouldCleanupWorkDir && opts.upload) {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }
}

const isEntrypoint =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
