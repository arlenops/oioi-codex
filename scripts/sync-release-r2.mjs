#!/usr/bin/env node

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const DEFAULT_R2_PUBLIC_BASE =
  "https://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev";
const DEFAULT_REPO = "arlenops/oioi-codex";
const DEFAULT_SLUG = "oioi-codex";
const DEFAULT_APP_NAME = "OiOi-Codex";

function parseArgs(argv) {
  const opts = {
    assetsDir: "release-assets",
    outDir: "",
    tag: "",
    slug: DEFAULT_SLUG,
    appName: DEFAULT_APP_NAME,
    r2PublicBase: DEFAULT_R2_PUBLIC_BASE,
    repo: DEFAULT_REPO,
    generateDownloadPage: false,
    noGithubReleasePage: false,
    dryRun: false,
    upload: false,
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
      case "--assets-dir":
        opts.assetsDir = next();
        break;
      case "--out-dir":
        opts.outDir = next();
        break;
      case "--tag":
        opts.tag = next();
        break;
      case "--slug":
        opts.slug = next();
        break;
      case "--app-name":
        opts.appName = next();
        break;
      case "--r2-public-base":
        opts.r2PublicBase = next();
        break;
      case "--repo":
        opts.repo = next();
        break;
      case "--generate-download-page":
        opts.generateDownloadPage = true;
        break;
      case "--no-github-release-page":
        opts.noGithubReleasePage = true;
        break;
      case "--dry-run":
        opts.dryRun = true;
        break;
      case "--upload":
        opts.upload = true;
        break;
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }
  if (!opts.tag.trim()) {
    throw new Error("--tag is required (e.g. v0.1.0)");
  }
  opts.tag = opts.tag.trim();
  opts.slug = opts.slug.trim();
  if (!/^[a-z0-9][a-z0-9-]*$/.test(opts.slug)) {
    throw new Error("--slug must match ^[a-z0-9][a-z0-9-]*$");
  }
  opts.appName = opts.appName.trim();
  if (!opts.appName) {
    throw new Error("--app-name must not be empty");
  }
  opts.r2PublicBase = opts.r2PublicBase.trim().replace(/\/+$/, "");
  if (!opts.r2PublicBase.startsWith("https://")) {
    throw new Error("--r2-public-base must be an https:// URL");
  }
  if (!opts.outDir) {
    opts.outDir = opts.assetsDir;
  }
  return opts;
}

function sha256File(filePath) {
  const hash = createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function matchDownloadKey(filename) {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".dmg")) return "macos_dmg";
  if (lower.endsWith("-macos.zip")) return "macos_zip";
  if (lower.endsWith("-windows-arm64.msi")) return "win_arm64_msi";
  if (lower.endsWith("-windows-arm64-portable.zip"))
    return "win_arm64_portable";
  if (lower.endsWith("-windows.msi")) return "win_x64_msi";
  if (lower.endsWith("-windows-portable.zip")) return "win_x64_portable";
  if (lower.endsWith("-linux-arm64.appimage")) return "linux_arm64_appimage";
  if (lower.endsWith("-linux-x86_64.appimage")) return "linux_x64_appimage";
  if (lower.endsWith("-linux-arm64.deb")) return "linux_arm64_deb";
  if (lower.endsWith("-linux-x86_64.deb")) return "linux_x64_deb";
  if (lower.endsWith("-linux-arm64.rpm")) return "linux_arm64_rpm";
  if (lower.endsWith("-linux-x86_64.rpm")) return "linux_x64_rpm";
  return null;
}

function matchUpdaterKeys(filename) {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".tar.gz")) return ["darwin-aarch64", "darwin-x86_64"];
  if (lower.endsWith("-windows-arm64.msi")) return ["windows-aarch64"];
  if (lower.endsWith("-windows.msi")) return ["windows-x86_64"];
  if (lower.endsWith("-linux-arm64.appimage")) return ["linux-aarch64"];
  if (lower.endsWith("-linux-x86_64.appimage")) return ["linux-x86_64"];
  if (lower.endsWith("-linux-arm64.deb")) return ["linux-aarch64-deb"];
  if (lower.endsWith("-linux-x86_64.deb")) return ["linux-x86_64-deb"];
  if (lower.endsWith("-linux-arm64.rpm")) return ["linux-aarch64-rpm"];
  if (lower.endsWith("-linux-x86_64.rpm")) return ["linux-x86_64-rpm"];
  return [];
}

function escapeHtml(raw) {
  return String(raw)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatMb(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "-";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderDownloadPageHtml({ appName, version, pubDate, downloads }) {
  const title = `${appName} 客户端下载`;
  const platformSpecs = [
    {
      group: "macOS",
      key: "macos_dmg",
      label: "macOS 安装镜像 (.dmg · Apple Silicon / Intel)",
      badge: "推荐",
    },
    {
      group: "macOS",
      key: "macos_zip",
      label: "macOS 绿色解压版 (.zip)",
      badge: "",
    },
    {
      group: "Windows",
      key: "win_x64_msi",
      label: "Windows 64位 安装程序 (.msi · x64)",
      badge: "推荐",
    },
    {
      group: "Windows",
      key: "win_x64_portable",
      label: "Windows 64位 绿色免安装版 (.zip)",
      badge: "",
    },
    {
      group: "Windows",
      key: "win_arm64_msi",
      label: "Windows ARM64 安装程序 (.msi)",
      badge: "",
    },
    {
      group: "Windows",
      key: "win_arm64_portable",
      label: "Windows ARM64 绿色免安装版 (.zip)",
      badge: "",
    },
    {
      group: "Linux",
      key: "linux_x64_appimage",
      label: "Linux x86_64 (.AppImage)",
      badge: "通用",
    },
    {
      group: "Linux",
      key: "linux_x64_deb",
      label: "Linux x86_64 Debian / Ubuntu (.deb)",
      badge: "",
    },
    {
      group: "Linux",
      key: "linux_x64_rpm",
      label: "Linux x86_64 Fedora / RHEL (.rpm)",
      badge: "",
    },
    {
      group: "Linux",
      key: "linux_arm64_appimage",
      label: "Linux ARM64 (.AppImage)",
      badge: "",
    },
    {
      group: "Linux",
      key: "linux_arm64_deb",
      label: "Linux ARM64 Debian / Ubuntu (.deb)",
      badge: "",
    },
    {
      group: "Linux",
      key: "linux_arm64_rpm",
      label: "Linux ARM64 Fedora / RHEL (.rpm)",
      badge: "",
    },
  ];

  const groups = ["macOS", "Windows", "Linux"];
  const groupHtml = groups
    .map((groupName) => {
      const items = platformSpecs
        .filter((spec) => spec.group === groupName && downloads[spec.key])
        .map((spec) => {
          const item = downloads[spec.key];
          return `
            <div class="asset-card">
              <div class="asset-head">
                <div>
                  <div class="asset-title">
                    <span>${escapeHtml(spec.label)}</span>
                    ${
                      spec.badge
                        ? `<span class="badge">${escapeHtml(spec.badge)}</span>`
                        : ""
                    }
                  </div>
                  <div class="asset-meta">${escapeHtml(item.filename)} · ${escapeHtml(formatMb(item.size))}</div>
                </div>
                <a class="btn-dl" href="${escapeHtml(item.url)}">下载</a>
              </div>
              <div class="sha-row">
                <span class="sha-label">SHA-256</span>
                <code class="sha-val">${escapeHtml(item.sha256)}</code>
                <button type="button" class="btn-copy" data-copy="${escapeHtml(item.sha256)}">复制</button>
              </div>
            </div>`;
        })
        .join("");

      if (!items) return "";
      return `
        <section class="group">
          <h2>${escapeHtml(groupName)}</h2>
          <div class="asset-list">${items}</div>
        </section>`;
    })
    .filter(Boolean)
    .join("");

  const recommendedMap = {};
  for (const key of [
    "macos_dmg",
    "win_x64_msi",
    "win_arm64_msi",
    "linux_x64_appimage",
    "linux_arm64_appimage",
  ]) {
    if (downloads[key]) {
      recommendedMap[key] = {
        url: downloads[key].url,
        filename: downloads[key].filename,
        size: formatMb(downloads[key].size),
      };
    }
  }
  const safeJson = JSON.stringify(recommendedMap).replace(/</g, "\\u003c");

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)} v${escapeHtml(version)}</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f6f6f4;
      --surface: #ffffff;
      --subtle: #f1f1ee;
      --border: rgba(15, 23, 42, 0.1);
      --fg: #111827;
      --fg-muted: #6b7280;
      --accent: #111827;
      --accent-fg: #ffffff;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0e0e10;
        --surface: #18181b;
        --subtle: #232327;
        --border: rgba(255, 255, 255, 0.12);
        --fg: #f4f4f5;
        --fg-muted: #a1a1aa;
        --accent: #f4f4f5;
        --accent-fg: #09090b;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      background: var(--bg);
      color: var(--fg);
      line-height: 1.5;
      padding: 32px 16px 56px;
    }
    .wrap {
      max-width: 880px;
      margin: 0 auto;
    }
    .hero {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 20px;
      padding: 28px;
      margin-bottom: 24px;
    }
    .hero-top {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    h1 {
      margin: 0;
      font-size: 26px;
      letter-spacing: -0.02em;
    }
    .ver-pill {
      display: inline-block;
      padding: 4px 12px;
      border-radius: 999px;
      background: var(--subtle);
      border: 1px solid var(--border);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 13px;
    }
    .sub {
      margin: 8px 0 0;
      color: var(--fg-muted);
      font-size: 14px;
    }
    .rec-box {
      margin-top: 20px;
      padding: 16px 18px;
      border-radius: 14px;
      background: var(--subtle);
      border: 1px solid var(--border);
      display: none;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 12px;
    }
    .rec-box.visible { display: flex; }
    .rec-label { font-size: 13px; color: var(--fg-muted); }
    .rec-file { font-size: 14px; font-weight: 600; margin-top: 2px; }
    .btn-primary {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 10px 22px;
      border-radius: 999px;
      background: var(--accent);
      color: var(--accent-fg);
      text-decoration: none;
      font-size: 14px;
      font-weight: 600;
    }
    .group { margin-top: 24px; }
    .group h2 {
      font-size: 15px;
      margin: 0 0 10px 4px;
      color: var(--fg-muted);
      font-weight: 600;
    }
    .asset-list {
      display: grid;
      gap: 10px;
    }
    .asset-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 14px 16px;
    }
    .asset-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .asset-title {
      font-size: 14px;
      font-weight: 600;
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .badge {
      font-size: 11px;
      font-weight: 500;
      padding: 1px 8px;
      border-radius: 999px;
      background: var(--subtle);
      border: 1px solid var(--border);
    }
    .asset-meta {
      font-size: 12px;
      color: var(--fg-muted);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      margin-top: 2px;
      word-break: break-all;
    }
    .btn-dl {
      display: inline-flex;
      align-items: center;
      padding: 6px 16px;
      border-radius: 999px;
      background: var(--accent);
      color: var(--accent-fg);
      text-decoration: none;
      font-size: 13px;
      font-weight: 500;
      flex-shrink: 0;
    }
    .sha-row {
      margin-top: 10px;
      padding-top: 8px;
      border-top: 1px dashed var(--border);
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      font-size: 11px;
    }
    .sha-label { color: var(--fg-muted); flex-shrink: 0; }
    .sha-val {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      color: var(--fg-muted);
      word-break: break-all;
      flex: 1;
      min-width: 180px;
    }
    .btn-copy {
      border: 1px solid var(--border);
      background: var(--subtle);
      color: var(--fg);
      border-radius: 999px;
      padding: 2px 10px;
      font-size: 11px;
      cursor: pointer;
    }
    .tip {
      margin-top: 28px;
      padding: 14px 18px;
      border-radius: 14px;
      background: var(--surface);
      border: 1px solid var(--border);
      font-size: 13px;
      color: var(--fg-muted);
    }
  </style>
</head>
<body>
  <main class="wrap">
    <section class="hero">
      <div class="hero-top">
        <h1>${escapeHtml(appName)} 桌面客户端</h1>
        <span class="ver-pill">v${escapeHtml(version)} · ${escapeHtml(pubDate.slice(0, 10))}</span>
      </div>
      <p class="sub">请根据您的操作系统选择对应安装包下载；安装完成后使用账号及激活码即可开始使用。</p>
      <div id="recommended-box" class="rec-box">
        <div>
          <div id="recommended-label" class="rec-label">已为您匹配当前系统推荐版本</div>
          <div id="recommended-file" class="rec-file"></div>
        </div>
        <a id="recommended-link" class="btn-primary" href="#">立即下载推荐版</a>
      </div>
    </section>

    ${groupHtml}

    <div class="tip">
      安装提示：Windows 用户推荐下载 .msi 安装包；macOS 如遇首次打开拦截提示，请在「系统设置 → 隐私与安全性」中允许打开。
    </div>
  </main>

  <script>
    (function () {
      var map = ${safeJson};
      var ua = (navigator.userAgent || "").toLowerCase();
      var plat = (navigator.platform || "").toLowerCase();
      var chosenKey = null;
      var osLabel = "";

      if (ua.indexOf("mac") !== -1 || plat.indexOf("mac") !== -1) {
        chosenKey = "macos_dmg";
        osLabel = "macOS";
      } else if (ua.indexOf("win") !== -1 || plat.indexOf("win") !== -1) {
        var isArm = ua.indexOf("arm64") !== -1 || ua.indexOf("aarch64") !== -1;
        if (!isArm && navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
          navigator.userAgentData.getHighEntropyValues(["architecture"]).then(function (info) {
            if (info && info.architecture === "arm" && map.win_arm64_msi) {
              showRec(map.win_arm64_msi, "Windows ARM64");
            }
          }).catch(function () {});
        }
        chosenKey = isArm && map.win_arm64_msi ? "win_arm64_msi" : "win_x64_msi";
        osLabel = isArm ? "Windows ARM64" : "Windows (64-bit)";
      } else if (ua.indexOf("linux") !== -1 || plat.indexOf("linux") !== -1) {
        var isLinuxArm = ua.indexOf("aarch64") !== -1 || ua.indexOf("arm64") !== -1;
        chosenKey = isLinuxArm && map.linux_arm64_appimage ? "linux_arm64_appimage" : "linux_x64_appimage";
        osLabel = isLinuxArm ? "Linux ARM64" : "Linux x86_64";
      }

      function showRec(entry, label) {
        var box = document.getElementById("recommended-box");
        var lbl = document.getElementById("recommended-label");
        var file = document.getElementById("recommended-file");
        var link = document.getElementById("recommended-link");
        if (!box || !lbl || !file || !link || !entry) return;
        lbl.textContent = "检测到您的系统为 " + label + "，推荐下载：";
        file.textContent = entry.filename + " (" + entry.size + ")";
        link.href = entry.url;
        box.classList.add("visible");
      }

      if (chosenKey && map[chosenKey]) {
        showRec(map[chosenKey], osLabel);
      }

      document.addEventListener("click", function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest(".btn-copy") : null;
        if (!btn) return;
        var val = btn.getAttribute("data-copy") || "";
        if (!val || !navigator.clipboard) return;
        navigator.clipboard.writeText(val).then(function () {
          var prev = btn.textContent;
          btn.textContent = "已复制";
          setTimeout(function () {
            btn.textContent = prev;
          }, 1500);
        }).catch(function () {});
      });
    })();
  </script>
</body>
</html>
`;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const assetsDir = path.resolve(opts.assetsDir);
  const outDir = path.resolve(opts.outDir);

  if (!fs.existsSync(assetsDir)) {
    throw new Error(`Assets directory does not exist: ${assetsDir}`);
  }
  fs.mkdirSync(outDir, { recursive: true });

  const entries = fs.readdirSync(assetsDir, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();

  const version = opts.tag.replace(/^(?:gpt-)?v/, "");
  const pubDate = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const versionPrefixUrl = `${opts.r2PublicBase}/releases/${opts.slug}/${encodeURIComponent(opts.tag)}`;

  const platforms = {};
  const downloads = {};
  const uploadableAssets = [];
  const generatedFileNames = new Set([
    "latest.json",
    "r2-latest.json",
    "downloads.json",
    "index.html",
  ]);

  for (const name of files) {
    if (generatedFileNames.has(name)) {
      continue;
    }
    const fullPath = path.join(assetsDir, name);
    uploadableAssets.push({ name, fullPath });

    if (name.endsWith(".sig")) {
      const artifactName = name.slice(0, -4);
      const artifactPath = path.join(assetsDir, artifactName);
      if (!fs.existsSync(artifactPath)) {
        continue;
      }
      const sigContent = fs.readFileSync(fullPath, "utf8").trim();
      if (!sigContent) {
        continue;
      }
      const updaterKeys = matchUpdaterKeys(artifactName);
      for (const platformKey of updaterKeys) {
        platforms[platformKey] = {
          signature: sigContent,
          url: `${versionPrefixUrl}/${encodeURIComponent(artifactName)}`,
        };
      }
      continue;
    }

    const dlKey = matchDownloadKey(name);
    if (dlKey) {
      const stat = fs.statSync(fullPath);
      downloads[dlKey] = {
        filename: name,
        url: `${versionPrefixUrl}/${encodeURIComponent(name)}`,
        size: stat.size,
        sha256: sha256File(fullPath),
      };
    }
  }

  const latestManifest = {
    version,
    notes: `Release ${opts.tag}`,
    pub_date: pubDate,
    platforms,
  };

  const releasePage = opts.noGithubReleasePage
    ? `${opts.r2PublicBase}/releases/${opts.slug}/index.html`
    : `https://github.com/${opts.repo}/releases/tag/${encodeURIComponent(opts.tag)}`;

  const downloadsManifest = {
    version,
    tag: opts.tag,
    pub_date: pubDate,
    cdn_base: opts.r2PublicBase,
    release_page: releasePage,
    downloads,
  };

  const r2LatestPath = path.join(outDir, "r2-latest.json");
  const downloadsPath = path.join(outDir, "downloads.json");
  fs.writeFileSync(
    r2LatestPath,
    `${JSON.stringify(latestManifest, null, 2)}\n`,
  );
  fs.writeFileSync(
    downloadsPath,
    `${JSON.stringify(downloadsManifest, null, 2)}\n`,
  );

  let downloadPagePath = "";
  if (opts.generateDownloadPage) {
    downloadPagePath = path.join(outDir, "index.html");
    fs.writeFileSync(
      downloadPagePath,
      renderDownloadPageHtml({
        appName: opts.appName,
        version,
        pubDate,
        downloads,
      }),
    );
  }

  console.log(
    `Generated R2 manifests in ${outDir} (slug=${opts.slug}): ${Object.keys(platforms).length} updater platform(s), ${Object.keys(downloads).length} download artifact(s)${downloadPagePath ? ", download page index.html" : ""}.`,
  );

  if (opts.dryRun || !opts.upload) {
    return;
  }

  const rawEndpoint = (process.env.R2_ENDPOINT || "")
    .trim()
    .replace(/\/+$/, "");
  const bucket = (process.env.R2_BUCKET || "").trim();
  const endpoint =
    bucket && rawEndpoint.endsWith(`/${bucket}`)
      ? rawEndpoint.slice(0, -(bucket.length + 1))
      : rawEndpoint;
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

  for (const { name, fullPath } of uploadableAssets) {
    s3Cp(fullPath, `s3://${bucket}/releases/${opts.slug}/${opts.tag}/${name}`, [
      "--cache-control",
      "public, max-age=31536000, immutable",
    ]);
  }

  const jsonArgs = [
    "--content-type",
    "application/json; charset=utf-8",
    "--cache-control",
    "public, max-age=60, must-revalidate",
  ];
  s3Cp(
    r2LatestPath,
    `s3://${bucket}/releases/${opts.slug}/${opts.tag}/latest.json`,
    jsonArgs,
  );
  s3Cp(
    r2LatestPath,
    `s3://${bucket}/releases/${opts.slug}/latest.json`,
    jsonArgs,
  );
  s3Cp(
    downloadsPath,
    `s3://${bucket}/releases/${opts.slug}/${opts.tag}/downloads.json`,
    jsonArgs,
  );
  s3Cp(
    downloadsPath,
    `s3://${bucket}/releases/${opts.slug}/downloads.json`,
    jsonArgs,
  );

  if (downloadPagePath) {
    const htmlArgs = [
      "--content-type",
      "text/html; charset=utf-8",
      "--cache-control",
      "public, max-age=60, must-revalidate",
    ];
    s3Cp(
      downloadPagePath,
      `s3://${bucket}/releases/${opts.slug}/${opts.tag}/index.html`,
      htmlArgs,
    );
    s3Cp(
      downloadPagePath,
      `s3://${bucket}/releases/${opts.slug}/index.html`,
      htmlArgs,
    );
  }

  console.log(
    `Uploaded ${uploadableAssets.length} release assets and R2 manifests to s3://${bucket}/releases/${opts.slug}/.`,
  );
}

main();
