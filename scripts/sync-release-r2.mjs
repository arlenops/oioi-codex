#!/usr/bin/env node

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_R2_PUBLIC_BASE =
  "https://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev";
const DEFAULT_REPO = "arlenops/oioi-codex";
const DEFAULT_SLUG = "oioi-codex";
const DEFAULT_APP_NAME = "OiOi-Codex";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const opts = {
    assetsDir: "release-assets",
    outDir: "",
    tag: "",
    slug: DEFAULT_SLUG,
    appName: DEFAULT_APP_NAME,
    r2PublicBase: DEFAULT_R2_PUBLIC_BASE,
    repo: DEFAULT_REPO,
    refreshPageFromUrl: "",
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
      case "--refresh-page-from-url":
        opts.refreshPageFromUrl = next();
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

  opts.refreshPageFromUrl = opts.refreshPageFromUrl.trim();
  if (opts.refreshPageFromUrl) {
    if (!opts.refreshPageFromUrl.startsWith("https://")) {
      throw new Error("--refresh-page-from-url must be an https:// URL");
    }
    opts.generateDownloadPage = true;
  } else if (!opts.tag.trim()) {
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
    opts.outDir = opts.refreshPageFromUrl ? "release-page-out" : opts.assetsDir;
  }
  return opts;
}

function sha256File(filePath) {
  const hash = createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function readIconDataUri(relPath) {
  const fullPath = path.join(REPO_ROOT, relPath);
  try {
    if (!fs.existsSync(fullPath)) return "";
    const buf = fs.readFileSync(fullPath);
    if (!buf.length) return "";
    return `data:image/png;base64,${buf.toString("base64")}`;
  } catch {
    return "";
  }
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

const OS_SVG_ICONS = {
  macOS: `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z"/></svg>`,
  Windows: `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 3h8.5v8.5H3V3zm9.5 0H21v8.5h-8.5V3zM3 12.5h8.5V21H3v-8.5zm9.5 0H21V21h-8.5v-8.5z"/></svg>`,
  Linux: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>`,
};

function renderDownloadPageHtml({ appName, version, pubDate, downloads }) {
  const logo128 = readIconDataUri("src-tauri/icons/128x128.png");
  const icon32 = readIconDataUri("src-tauri/icons/32x32.png") || logo128;

  const fallbackLogoSvg = `<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><rect width="64" height="64" rx="16" fill="currentColor"/><path d="M21 25l8 7-8 7M33 39h10" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const logoImgHtml = (cls) =>
    logo128
      ? `<img src="${logo128}" alt="${escapeHtml(appName)}" class="${cls}" draggable="false" />`
      : `<span class="${cls} logo-svg">${fallbackLogoSvg}</span>`;

  const faviconTag = icon32
    ? `<link rel="icon" type="image/png" href="${icon32}" />`
    : "";

  const releaseDate = String(pubDate || "").slice(0, 10) || "Latest";
  const pageTitle = `${appName} 客户端下载 · v${version}`;

  const platformSpecs = [
    {
      group: "macOS",
      key: "macos_dmg",
      title: "macOS 通用安装镜像 (.dmg)",
      sub: "同时原生支持 Apple Silicon (M1-M4) 与 Intel 处理器",
      badge: "推荐",
      featured: true,
      ext: ".dmg",
    },
    {
      group: "macOS",
      key: "macos_zip",
      title: "macOS 绿色解压版 (.zip)",
      sub: "解压后拖入「应用程序」目录即可使用",
      badge: "便携",
      featured: false,
      ext: ".zip",
    },
    {
      group: "Windows",
      key: "win_x64_msi",
      title: "Windows 64 位安装程序 (.msi)",
      sub: "标准安装包 · 支持应用内静默检测与自动更新",
      badge: "推荐",
      featured: true,
      ext: ".msi",
    },
    {
      group: "Windows",
      key: "win_x64_portable",
      title: "Windows 64 位绿色免安装版 (.zip)",
      sub: "解压即用，配置独立保存，不写入系统安装目录",
      badge: "免安装",
      featured: false,
      ext: ".zip",
    },
    {
      group: "Windows",
      key: "win_arm64_msi",
      title: "Windows ARM64 安装程序 (.msi)",
      sub: "专为骁龙等 Windows ARM64 设备原生编译",
      badge: "ARM64",
      featured: false,
      ext: ".msi",
    },
    {
      group: "Windows",
      key: "win_arm64_portable",
      title: "Windows ARM64 绿色免安装版 (.zip)",
      sub: "ARM64 设备解压即用版本",
      badge: "ARM64",
      featured: false,
      ext: ".zip",
    },
    {
      group: "Linux",
      key: "linux_x64_appimage",
      title: "Linux x86_64 通用包 (.AppImage)",
      sub: "赋予可执行权限后直接运行，兼容主流发行版与自动更新",
      badge: "推荐",
      featured: true,
      ext: ".AppImage",
    },
    {
      group: "Linux",
      key: "linux_x64_deb",
      title: "Debian / Ubuntu x86_64 (.deb)",
      sub: "适用于 Ubuntu、Debian、Linux Mint 等 APT 发行版",
      badge: ".deb",
      featured: false,
      ext: ".deb",
    },
    {
      group: "Linux",
      key: "linux_x64_rpm",
      title: "Fedora / RHEL x86_64 (.rpm)",
      sub: "适用于 Fedora、CentOS、openSUSE 等 RPM 发行版",
      badge: ".rpm",
      featured: false,
      ext: ".rpm",
    },
    {
      group: "Linux",
      key: "linux_arm64_appimage",
      title: "Linux ARM64 通用包 (.AppImage)",
      sub: "ARM64 / aarch64 设备通用单文件格式",
      badge: "ARM64",
      featured: false,
      ext: ".AppImage",
    },
    {
      group: "Linux",
      key: "linux_arm64_deb",
      title: "Debian / Ubuntu ARM64 (.deb)",
      sub: "ARM64 APT 发行版原生包",
      badge: "ARM64",
      featured: false,
      ext: ".deb",
    },
    {
      group: "Linux",
      key: "linux_arm64_rpm",
      title: "Fedora / RHEL ARM64 (.rpm)",
      sub: "ARM64 RPM 发行版原生包",
      badge: "ARM64",
      featured: false,
      ext: ".rpm",
    },
  ];

  const renderAssetCard = (spec, item, isFeatured) => {
    const shaId = `sha-${spec.key}`;
    return `
      <article class="pkg-card ${isFeatured ? "pkg-featured" : ""}">
        <div class="pkg-top">
          <div class="pkg-info">
            <div class="pkg-title-row">
              <h3>${escapeHtml(spec.title)}</h3>
              ${
                spec.badge
                  ? `<span class="pkg-badge ${isFeatured ? "pkg-badge-accent" : ""}">${escapeHtml(spec.badge)}</span>`
                  : ""
              }
            </div>
            <p class="pkg-sub">${escapeHtml(spec.sub)}</p>
          </div>
          <a class="btn-download ${isFeatured ? "btn-download-primary" : ""}" href="${escapeHtml(item.url)}">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            <span>下载${isFeatured ? "推荐版" : ` ${escapeHtml(spec.ext)}`}</span>
          </a>
        </div>
        <div class="pkg-foot">
          <span class="pkg-file" title="${escapeHtml(item.filename)}">${escapeHtml(item.filename)} · ${escapeHtml(formatMb(item.size))}</span>
          <div class="pkg-actions">
            <button type="button" class="pill-action btn-copy-sha" data-sha="${escapeHtml(item.sha256)}">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
              <span>复制 SHA-256</span>
            </button>
            <button type="button" class="pill-action btn-toggle-sha" data-target="${escapeHtml(shaId)}" aria-expanded="false">查看校验值</button>
          </div>
        </div>
        <div id="${escapeHtml(shaId)}" class="sha-drawer" hidden>
          <span class="sha-tag">SHA-256</span>
          <code class="sha-code">${escapeHtml(item.sha256)}</code>
        </div>
      </article>`;
  };

  const groups = ["macOS", "Windows", "Linux"];
  const tabButtonsHtml = groups
    .filter((groupName) =>
      platformSpecs.some((s) => s.group === groupName && downloads[s.key]),
    )
    .map(
      (groupName, idx) => `
      <button
        type="button"
        role="tab"
        class="tab-btn ${idx === 0 ? "is-active" : ""}"
        data-os-tab="${escapeHtml(groupName)}"
        aria-selected="${idx === 0 ? "true" : "false"}"
      >
        ${OS_SVG_ICONS[groupName] || ""}
        <span>${escapeHtml(groupName)}</span>
      </button>`,
    )
    .join("");

  const panelsHtml = groups
    .map((groupName, idx) => {
      const specs = platformSpecs.filter(
        (spec) => spec.group === groupName && downloads[spec.key],
      );
      if (!specs.length) return "";
      const featuredSpec = specs.find((s) => s.featured) || specs[0];
      const secondarySpecs = specs.filter((s) => s.key !== featuredSpec.key);

      return `
        <div class="tab-panel ${idx === 0 ? "is-active" : ""}" data-os-panel="${escapeHtml(groupName)}" ${idx === 0 ? "" : "hidden"}>
          ${renderAssetCard(featuredSpec, downloads[featuredSpec.key], true)}
          ${
            secondarySpecs.length
              ? `<div class="pkg-grid">${secondarySpecs
                  .map((spec) =>
                    renderAssetCard(spec, downloads[spec.key], false),
                  )
                  .join("")}</div>`
              : ""
          }
        </div>`;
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
  const safeSvgJson = JSON.stringify(OS_SVG_ICONS).replace(/</g, "\\u003c");

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(pageTitle)}</title>
  ${faviconTag}
  <script>
    (function () {
      try {
        var saved = localStorage.getItem("oioi_dl_theme");
        var dark = saved === "dark" || (!saved && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
        if (dark) document.documentElement.classList.add("dark");
      } catch (e) {}
    })();
  </script>
  <style>
    :root {
      color-scheme: light;
      --bg: #fafaf9;
      --bg-grid: rgba(15, 23, 42, 0.035);
      --nav-bg: rgba(250, 250, 249, 0.78);
      --surface: #ffffff;
      --surface-soft: #f4f4f2;
      --surface-featured: linear-gradient(135deg, rgba(16, 185, 129, 0.06) 0%, rgba(255, 255, 255, 0.96) 55%);
      --border: rgba(15, 23, 42, 0.09);
      --border-strong: rgba(15, 23, 42, 0.16);
      --fg: #09090b;
      --fg-muted: #52525b;
      --fg-subtle: #71717a;
      --accent: #09090b;
      --accent-hover: #27272a;
      --accent-fg: #ffffff;
      --emerald: #10b981;
      --emerald-soft: rgba(16, 185, 129, 0.12);
      --emerald-text: #047857;
      --shadow-card: 0 1px 2px rgba(15, 23, 42, 0.04), 0 10px 28px -14px rgba(15, 23, 42, 0.08);
      --shadow-hero: 0 14px 36px -12px rgba(9, 9, 11, 0.35);
      --glow: radial-gradient(ellipse 68% 45% at 50% -8%, rgba(16, 185, 129, 0.13), transparent 70%);
    }
    html.dark {
      color-scheme: dark;
      --bg: #09090b;
      --bg-grid: rgba(255, 255, 255, 0.035);
      --nav-bg: rgba(9, 9, 11, 0.76);
      --surface: #121215;
      --surface-soft: #1b1b1f;
      --surface-featured: linear-gradient(135deg, rgba(16, 185, 129, 0.11) 0%, rgba(18, 18, 21, 0.98) 60%);
      --border: rgba(255, 255, 255, 0.1);
      --border-strong: rgba(255, 255, 255, 0.2);
      --fg: #fafafa;
      --fg-muted: #a1a1aa;
      --fg-subtle: #71717a;
      --accent: #fafafa;
      --accent-hover: #e4e4e7;
      --accent-fg: #09090b;
      --emerald: #34d399;
      --emerald-soft: rgba(52, 211, 153, 0.14);
      --emerald-text: #6ee7b7;
      --shadow-card: 0 1px 2px rgba(0, 0, 0, 0.3), 0 14px 32px -16px rgba(0, 0, 0, 0.6);
      --shadow-hero: 0 12px 32px -12px rgba(255, 255, 255, 0.22);
      --glow: radial-gradient(ellipse 68% 45% at 50% -8%, rgba(52, 211, 153, 0.16), transparent 70%);
    }
    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
      background-color: var(--bg);
      background-image:
        var(--glow),
        radial-gradient(var(--bg-grid) 1px, transparent 1px);
      background-size: 100% 620px, 24px 24px;
      background-repeat: no-repeat, repeat;
      color: var(--fg);
      -webkit-font-smoothing: antialiased;
      line-height: 1.55;
    }

    /* Sticky Navbar */
    .navbar {
      position: sticky;
      top: 0;
      z-index: 40;
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      background: var(--nav-bg);
      border-bottom: 1px solid var(--border);
    }
    .nav-inner {
      max-width: 980px;
      margin: 0 auto;
      height: 58px;
      padding: 0 20px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .nav-brand {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      text-decoration: none;
      color: var(--fg);
      font-weight: 650;
      font-size: 15px;
      letter-spacing: -0.02em;
    }
    .nav-logo {
      width: 28px;
      height: 28px;
      border-radius: 8px;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.14);
      object-fit: cover;
    }
    .nav-ver {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      font-weight: 500;
      padding: 2px 8px;
      border-radius: 999px;
      background: var(--surface-soft);
      border: 1px solid var(--border);
      color: var(--fg-muted);
    }
    .nav-links {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .nav-link {
      font-size: 13px;
      font-weight: 500;
      color: var(--fg-muted);
      text-decoration: none;
      padding: 6px 12px;
      border-radius: 999px;
      transition: background-color 0.15s, color 0.15s;
    }
    .nav-link:hover {
      background: var(--surface-soft);
      color: var(--fg);
    }
    .theme-btn {
      width: 34px;
      height: 34px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--fg-muted);
      cursor: pointer;
      transition: border-color 0.15s, color 0.15s, transform 0.15s;
    }
    .theme-btn:hover {
      border-color: var(--border-strong);
      color: var(--fg);
    }
    .theme-btn:active { transform: scale(0.95); }
    html:not(.dark) .icon-sun { display: none; }
    html.dark .icon-moon { display: none; }

    /* Container */
    .container {
      max-width: 980px;
      margin: 0 auto;
      padding: 44px 20px 72px;
    }

    /* Hero */
    .hero {
      text-align: center;
      max-width: 680px;
      margin: 0 auto;
    }
    .hero-icon-wrap {
      width: 74px;
      height: 74px;
      margin: 0 auto 20px;
      border-radius: 20px;
      padding: 5px;
      background: var(--surface);
      border: 1px solid var(--border);
      box-shadow: var(--shadow-card);
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .hero-logo {
      width: 100%;
      height: 100%;
      border-radius: 15px;
      object-fit: cover;
    }
    .status-pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 5px 14px;
      border-radius: 999px;
      background: var(--surface);
      border: 1px solid var(--border);
      font-size: 12.5px;
      color: var(--fg-muted);
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
    }
    .status-dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      background: var(--emerald);
      box-shadow: 0 0 0 3px var(--emerald-soft);
    }
    .hero h1 {
      margin: 18px 0 0;
      font-size: clamp(30px, 5vw, 44px);
      font-weight: 700;
      letter-spacing: -0.035em;
      line-height: 1.15;
    }
    .hero-subtitle {
      margin: 14px auto 0;
      max-width: 540px;
      font-size: 15.5px;
      color: var(--fg-muted);
    }
    .hero-cta-row {
      margin-top: 28px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 12px;
    }
    .btn-hero {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 9px;
      height: 48px;
      padding: 0 28px;
      border-radius: 999px;
      background: var(--accent);
      color: var(--accent-fg);
      text-decoration: none;
      font-size: 15px;
      font-weight: 600;
      box-shadow: var(--shadow-hero);
      transition: transform 0.16s, background-color 0.16s;
    }
    .btn-hero:hover {
      background: var(--accent-hover);
      transform: translateY(-1px);
    }
    .btn-hero:active { transform: translateY(0) scale(0.98); }
    .btn-secondary {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      height: 48px;
      padding: 0 20px;
      border-radius: 999px;
      background: var(--surface);
      border: 1px solid var(--border);
      color: var(--fg);
      text-decoration: none;
      font-size: 14px;
      font-weight: 500;
      transition: border-color 0.15s, background-color 0.15s;
    }
    .btn-secondary:hover {
      border-color: var(--border-strong);
      background: var(--surface-soft);
    }
    .hero-meta {
      margin-top: 12px;
      min-height: 20px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      color: var(--fg-subtle);
    }

    /* Feature Strip */
    .features {
      margin-top: 42px;
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 14px;
    }
    .feature-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 18px 20px;
      box-shadow: var(--shadow-card);
    }
    .feature-icon {
      width: 34px;
      height: 34px;
      border-radius: 10px;
      background: var(--surface-soft);
      border: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--fg);
      margin-bottom: 12px;
    }
    .feature-card h2 {
      margin: 0;
      font-size: 14.5px;
      font-weight: 600;
    }
    .feature-card p {
      margin: 5px 0 0;
      font-size: 13px;
      color: var(--fg-muted);
      line-height: 1.5;
    }

    /* Section Headings */
    .section {
      margin-top: 56px;
    }
    .section-head {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      justify-content: space-between;
      gap: 16px;
      margin-bottom: 18px;
    }
    .section-title {
      margin: 0;
      font-size: 21px;
      font-weight: 650;
      letter-spacing: -0.025em;
    }
    .section-desc {
      margin: 4px 0 0;
      font-size: 13.5px;
      color: var(--fg-muted);
    }

    /* Segmented Tabs */
    .tabs-bar {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 4px;
      border-radius: 999px;
      background: var(--surface-soft);
      border: 1px solid var(--border);
    }
    .tab-btn {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 7px 16px;
      border-radius: 999px;
      border: 0;
      background: transparent;
      color: var(--fg-muted);
      font-size: 13.5px;
      font-weight: 550;
      cursor: pointer;
      transition: background-color 0.16s, color 0.16s, box-shadow 0.16s;
    }
    .tab-btn:hover { color: var(--fg); }
    .tab-btn.is-active {
      background: var(--surface);
      color: var(--fg);
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);
    }

    /* Package Cards */
    .tab-panel { display: none; }
    .tab-panel.is-active { display: block; }
    .pkg-grid {
      margin-top: 12px;
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }
    .pkg-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 18px;
      padding: 18px 20px;
      box-shadow: var(--shadow-card);
      transition: border-color 0.16s;
    }
    .pkg-card:hover { border-color: var(--border-strong); }
    .pkg-featured {
      background: var(--surface-featured);
      border-color: rgba(16, 185, 129, 0.35);
      padding: 22px 24px;
    }
    .pkg-top {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 14px;
      flex-wrap: wrap;
    }
    .pkg-info { flex: 1; min-width: 210px; }
    .pkg-title-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .pkg-title-row h3 {
      margin: 0;
      font-size: 15.5px;
      font-weight: 650;
    }
    .pkg-featured .pkg-title-row h3 { font-size: 17px; }
    .pkg-badge {
      font-size: 11px;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: 999px;
      background: var(--surface-soft);
      border: 1px solid var(--border);
      color: var(--fg-muted);
    }
    .pkg-badge-accent {
      background: var(--emerald-soft);
      border-color: rgba(16, 185, 129, 0.3);
      color: var(--emerald-text);
    }
    .pkg-sub {
      margin: 5px 0 0;
      font-size: 13px;
      color: var(--fg-muted);
    }
    .btn-download {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 7px;
      height: 36px;
      padding: 0 16px;
      border-radius: 999px;
      background: var(--surface-soft);
      border: 1px solid var(--border);
      color: var(--fg);
      text-decoration: none;
      font-size: 13px;
      font-weight: 600;
      white-space: nowrap;
      flex-shrink: 0;
      transition: background-color 0.15s, border-color 0.15s, transform 0.15s;
    }
    .btn-download:hover {
      border-color: var(--border-strong);
      transform: translateY(-1px);
    }
    .btn-download-primary {
      height: 40px;
      padding: 0 20px;
      background: var(--accent);
      border-color: var(--accent);
      color: var(--accent-fg);
    }
    .btn-download-primary:hover {
      background: var(--accent-hover);
      border-color: var(--accent-hover);
    }
    .pkg-foot {
      margin-top: 14px;
      padding-top: 12px;
      border-top: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }
    .pkg-file {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11.5px;
      color: var(--fg-subtle);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      max-width: 100%;
    }
    .pkg-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }
    .pill-action {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 3px 10px;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: transparent;
      color: var(--fg-muted);
      font-size: 11.5px;
      font-weight: 500;
      cursor: pointer;
      transition: background-color 0.15s, color 0.15s, border-color 0.15s;
    }
    .pill-action:hover {
      background: var(--surface-soft);
      color: var(--fg);
    }
    .pill-action.is-copied {
      border-color: rgba(16, 185, 129, 0.45);
      background: var(--emerald-soft);
      color: var(--emerald-text);
    }
    .sha-drawer {
      margin-top: 10px;
      padding: 8px 12px;
      border-radius: 10px;
      background: var(--surface-soft);
      border: 1px solid var(--border);
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .sha-drawer[hidden] { display: none; }
    .sha-tag {
      font-size: 10.5px;
      font-weight: 600;
      color: var(--fg-subtle);
      flex-shrink: 0;
    }
    .sha-code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      color: var(--fg-muted);
      word-break: break-all;
    }

    /* Quick Start Steps */
    .steps-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 14px;
    }
    .step-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 18px 20px;
      box-shadow: var(--shadow-card);
    }
    .step-num {
      display: inline-block;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11.5px;
      font-weight: 700;
      color: var(--emerald-text);
      background: var(--emerald-soft);
      padding: 2px 9px;
      border-radius: 999px;
      margin-bottom: 10px;
    }
    .step-card h3 {
      margin: 0;
      font-size: 15px;
      font-weight: 600;
    }
    .step-card p {
      margin: 6px 0 0;
      font-size: 13px;
      color: var(--fg-muted);
    }

    /* FAQ Accordion */
    .faq-list {
      margin-top: 18px;
      display: grid;
      gap: 10px;
    }
    .faq-item {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 0 18px;
    }
    .faq-item summary {
      list-style: none;
      cursor: pointer;
      padding: 15px 0;
      font-size: 14px;
      font-weight: 600;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .faq-item summary::-webkit-details-marker { display: none; }
    .faq-item summary::after {
      content: "+";
      font-size: 18px;
      font-weight: 400;
      color: var(--fg-subtle);
      transition: transform 0.15s;
    }
    .faq-item[open] summary::after {
      content: "−";
      color: var(--fg);
    }
    .faq-body {
      padding: 0 0 16px;
      font-size: 13px;
      color: var(--fg-muted);
      line-height: 1.65;
    }
    .faq-body code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      padding: 1px 6px;
      border-radius: 6px;
      background: var(--surface-soft);
      border: 1px solid var(--border);
      color: var(--fg);
    }

    /* Footer */
    .footer {
      margin-top: 56px;
      padding-top: 24px;
      border-top: 1px solid var(--border);
      text-align: center;
      font-size: 12.5px;
      color: var(--fg-subtle);
    }

    @media (max-width: 760px) {
      .container { padding: 28px 16px 56px; }
      .features, .pkg-grid, .steps-grid { grid-template-columns: 1fr; }
      .nav-link { display: none; }
      .section-head { flex-direction: column; align-items: flex-start; }
    }
  </style>
</head>
<body>
  <header class="navbar">
    <div class="nav-inner">
      <a class="nav-brand" href="#">
        ${logoImgHtml("nav-logo")}
        <span>${escapeHtml(appName)}</span>
        <span class="nav-ver">v${escapeHtml(version)}</span>
      </a>
      <div class="nav-links">
        <a class="nav-link" href="#downloads">全部平台</a>
        <a class="nav-link" href="#guide">使用指南</a>
        <button type="button" id="theme-toggle" class="theme-btn" aria-label="切换深浅色主题" title="切换深浅色主题">
          <svg class="icon-sun" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>
          <svg class="icon-moon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>
        </button>
      </div>
    </div>
  </header>

  <main class="container">
    <section class="hero">
      <div class="hero-icon-wrap">
        ${logoImgHtml("hero-logo")}
      </div>
      <div class="status-pill">
        <span class="status-dot" aria-hidden="true"></span>
        <span>最新版本 v${escapeHtml(version)} · ${escapeHtml(releaseDate)} 发布</span>
      </div>
      <h1>${escapeHtml(appName)} 桌面客户端</h1>
      <p class="hero-subtitle">开箱即用的本地 AI 编程工作台，一键同步环境配置，输入激活码即可畅享多模型算力。</p>

      <div class="hero-cta-row">
        <a id="hero-primary-btn" class="btn-hero" href="#downloads">
          <span id="hero-os-icon"></span>
          <span id="hero-btn-text">选择下载安装包</span>
        </a>
        <a class="btn-secondary" href="#downloads">选择其他系统 ↓</a>
      </div>
      <div id="hero-meta" class="hero-meta"></div>
    </section>

    <section class="features" aria-label="核心特性">
      <div class="feature-card">
        <div class="feature-icon">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/></svg>
        </div>
        <h2>免配置即用</h2>
        <p>登录后自动写入本地配置与工作目录，零繁琐手工操作，打开客户端即可开始对话与编程。</p>
      </div>
      <div class="feature-card">
        <div class="feature-icon">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/></svg>
        </div>
        <h2>全模型与增强能力</h2>
        <p>支持 Codex 全系列及扩展模型切换，内置原生绘图技能与一键环境自检工具。</p>
      </div>
      <div class="feature-card">
        <div class="feature-icon">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
        </div>
        <h2>独立高速更新</h2>
        <p>桌面端自动检测最新版本更新，持续保持最佳兼容性与稳定性。</p>
      </div>
    </section>

    <section id="downloads" class="section">
      <div class="section-head">
        <div>
          <h2 class="section-title">选择对应系统下载</h2>
          <p class="section-desc">所有安装包均由官方自动化流水线签名构建，支持按平台切换查看。</p>
        </div>
        <div class="tabs-bar" role="tablist" aria-label="操作系统平台">
          ${tabButtonsHtml}
        </div>
      </div>
      ${panelsHtml}
    </section>

    <section id="guide" class="section">
      <div class="section-head">
        <div>
          <h2 class="section-title">三步快速上手</h2>
          <p class="section-desc">只需不到 2 分钟即可完成配置并开始使用。</p>
        </div>
      </div>

      <div class="steps-grid">
        <div class="step-card">
          <span class="step-num">STEP 01</span>
          <h3>下载并安装客户端</h3>
          <p>选择上方适配您电脑系统的推荐安装包并完成安装与启动。</p>
        </div>
        <div class="step-card">
          <span class="step-num">STEP 02</span>
          <h3>注册或登录账号</h3>
          <p>点击主界面登录按钮完成账号授权，系统将自动配置本地运行环境。</p>
        </div>
        <div class="step-card">
          <span class="step-num">STEP 03</span>
          <h3>输入激活码开通</h3>
          <p>点击「激活码开通」输入套餐激活码，额度实时生效即可畅用。</p>
        </div>
      </div>

      <div class="faq-list">
        <details class="faq-item">
          <summary>macOS 首次打开提示「无法验证开发者」或「已损坏」怎么办？</summary>
          <div class="faq-body">
            请先将 <code>${escapeHtml(appName)}.app</code> 拖入「应用程序」文件夹；若系统弹窗拦截，打开「系统设置 → 隐私与安全性」下滑找到拦截提示并点击「仍要打开」，或在终端运行 <code>xattr -cr /Applications/${escapeHtml(appName)}.app</code> 后重新启动。
          </div>
        </details>
        <details class="faq-item">
          <summary>Windows 安装版 (.msi) 与绿色免安装版 (.zip) 有什么区别？</summary>
          <div class="faq-body">
            日常使用推荐下载 <strong>.msi 安装版</strong>，支持创建桌面快捷方式与应用内静默更新；若需放到 U 盘或免安装使用可选择绿色 <code>-Portable.zip</code>。若 Windows Defender SmartScreen 提示未知发布者，点击「更多信息 → 仍要运行」即可。
          </div>
        </details>
        <details class="faq-item">
          <summary>如何核对安装包 SHA-256 完整性？</summary>
          <div class="faq-body">
            每张下载卡片右上或底部均提供一键复制 SHA-256。macOS/Linux 可运行 <code>shasum -a 256 文件名</code>，Windows PowerShell 可运行 <code>Get-FileHash 文件名 -Algorithm SHA256</code> 进行比对。
          </div>
        </details>
      </div>
    </section>

    <footer class="footer">
      ${escapeHtml(appName)} Desktop · v${escapeHtml(version)} · 独立高速分发通道
    </footer>
  </main>

  <script>
    (function () {
      var map = ${safeJson};
      var svgIcons = ${safeSvgJson};
      var ua = (navigator.userAgent || "").toLowerCase();
      var plat = (navigator.platform || "").toLowerCase();

      function activateTab(groupName) {
        var btns = document.querySelectorAll("[data-os-tab]");
        var panels = document.querySelectorAll("[data-os-panel]");
        var matched = false;
        btns.forEach(function (btn) {
          var isTarget = btn.getAttribute("data-os-tab") === groupName;
          if (isTarget) matched = true;
          btn.classList.toggle("is-active", isTarget);
          btn.setAttribute("aria-selected", isTarget ? "true" : "false");
        });
        if (!matched && btns.length) {
          groupName = btns[0].getAttribute("data-os-tab");
          btns[0].classList.add("is-active");
          btns[0].setAttribute("aria-selected", "true");
        }
        panels.forEach(function (panel) {
          var show = panel.getAttribute("data-os-panel") === groupName;
          panel.classList.toggle("is-active", show);
          if (show) panel.removeAttribute("hidden");
          else panel.setAttribute("hidden", "");
        });
      }

      document.addEventListener("click", function (ev) {
        var tabBtn = ev.target && ev.target.closest ? ev.target.closest("[data-os-tab]") : null;
        if (tabBtn) {
          activateTab(tabBtn.getAttribute("data-os-tab"));
          return;
        }
        var copyBtn = ev.target && ev.target.closest ? ev.target.closest(".btn-copy-sha") : null;
        if (copyBtn) {
          var val = copyBtn.getAttribute("data-sha") || "";
          if (!val || !navigator.clipboard) return;
          navigator.clipboard.writeText(val).then(function () {
            copyBtn.classList.add("is-copied");
            var label = copyBtn.querySelector("span");
            if (label) label.textContent = "已复制";
            setTimeout(function () {
              copyBtn.classList.remove("is-copied");
              if (label) label.textContent = "复制 SHA-256";
            }, 1600);
          }).catch(function () {});
          return;
        }
        var toggleBtn = ev.target && ev.target.closest ? ev.target.closest(".btn-toggle-sha") : null;
        if (toggleBtn) {
          var targetId = toggleBtn.getAttribute("data-target");
          var drawer = targetId ? document.getElementById(targetId) : null;
          if (!drawer) return;
          var willOpen = drawer.hasAttribute("hidden");
          if (willOpen) drawer.removeAttribute("hidden");
          else drawer.setAttribute("hidden", "");
          toggleBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
          toggleBtn.textContent = willOpen ? "收起校验值" : "查看校验值";
          return;
        }
      });

      var themeBtn = document.getElementById("theme-toggle");
      if (themeBtn) {
        themeBtn.addEventListener("click", function () {
          var isDark = document.documentElement.classList.toggle("dark");
          try {
            localStorage.setItem("oioi_dl_theme", isDark ? "dark" : "light");
          } catch (e) {}
        });
      }

      function applyHeroRecommendation(entry, tabGroup, btnLabel, archNote) {
        var heroBtn = document.getElementById("hero-primary-btn");
        var heroText = document.getElementById("hero-btn-text");
        var heroIcon = document.getElementById("hero-os-icon");
        var heroMeta = document.getElementById("hero-meta");
        if (!heroBtn || !heroText || !entry) return;
        heroBtn.href = entry.url;
        heroText.textContent = btnLabel;
        if (heroIcon) heroIcon.innerHTML = svgIcons[tabGroup] || "";
        if (heroMeta) {
          heroMeta.textContent = entry.filename + " · " + entry.size + (archNote ? " · " + archNote : "");
        }
        activateTab(tabGroup);
      }

      if (ua.indexOf("mac") !== -1 || plat.indexOf("mac") !== -1) {
        if (map.macos_dmg) {
          applyHeroRecommendation(map.macos_dmg, "macOS", "立即下载 macOS 版", "支持 M 系列与 Intel 芯片");
        }
      } else if (ua.indexOf("win") !== -1 || plat.indexOf("win") !== -1) {
        var isArm = ua.indexOf("arm64") !== -1 || ua.indexOf("aarch64") !== -1;
        if (isArm && map.win_arm64_msi) {
          applyHeroRecommendation(map.win_arm64_msi, "Windows", "立即下载 Windows ARM64 版", "Windows ARM64 原生安装程序");
        } else if (map.win_x64_msi) {
          applyHeroRecommendation(map.win_x64_msi, "Windows", "立即下载 Windows 版", "Windows 64 位安装程序 (.msi)");
        }
        if (!isArm && navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
          navigator.userAgentData.getHighEntropyValues(["architecture"]).then(function (info) {
            if (info && info.architecture === "arm" && map.win_arm64_msi) {
              applyHeroRecommendation(map.win_arm64_msi, "Windows", "立即下载 Windows ARM64 版", "Windows ARM64 原生安装程序");
            }
          }).catch(function () {});
        }
      } else if (ua.indexOf("linux") !== -1 || plat.indexOf("linux") !== -1) {
        var isLinuxArm = ua.indexOf("aarch64") !== -1 || ua.indexOf("arm64") !== -1;
        if (isLinuxArm && map.linux_arm64_appimage) {
          applyHeroRecommendation(map.linux_arm64_appimage, "Linux", "立即下载 Linux ARM64 版", "Linux aarch64 AppImage");
        } else if (map.linux_x64_appimage) {
          applyHeroRecommendation(map.linux_x64_appimage, "Linux", "立即下载 Linux 版", "Linux x86_64 AppImage");
        }
      }
    })();
  </script>
</body>
</html>
`;
}

function createR2Uploader() {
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

  return { bucket, s3Cp };
}

async function runRefreshPageFromUrl(opts) {
  const outDir = path.resolve(opts.outDir);
  fs.mkdirSync(outDir, { recursive: true });

  const resp = await fetch(opts.refreshPageFromUrl);
  if (!resp.ok) {
    throw new Error(
      `Failed to fetch ${opts.refreshPageFromUrl}: HTTP ${resp.status}`,
    );
  }
  const manifest = await resp.json();
  const version = String(manifest?.version || "").trim();
  const tag = String(opts.tag || manifest?.tag || "").trim();
  const pubDate =
    String(manifest?.pub_date || "").trim() ||
    new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const downloads = manifest?.downloads;

  if (
    !version ||
    !tag ||
    !downloads ||
    typeof downloads !== "object" ||
    Array.isArray(downloads)
  ) {
    throw new Error(
      `Invalid downloads manifest from ${opts.refreshPageFromUrl}: missing version, tag, or downloads`,
    );
  }

  const downloadPagePath = path.join(outDir, "index.html");
  fs.writeFileSync(
    downloadPagePath,
    renderDownloadPageHtml({
      appName: opts.appName,
      version,
      pubDate,
      downloads,
    }),
  );

  console.log(
    `Refreshed R2 download page in ${downloadPagePath} (slug=${opts.slug}, tag=${tag}, version=${version}, artifacts=${Object.keys(downloads).length}).`,
  );

  if (opts.dryRun || !opts.upload) {
    return;
  }

  const { bucket, s3Cp } = createR2Uploader();
  const htmlArgs = [
    "--content-type",
    "text/html; charset=utf-8",
    "--cache-control",
    "public, max-age=60, must-revalidate",
  ];
  s3Cp(
    downloadPagePath,
    `s3://${bucket}/releases/${opts.slug}/${tag}/index.html`,
    htmlArgs,
  );
  s3Cp(
    downloadPagePath,
    `s3://${bucket}/releases/${opts.slug}/index.html`,
    htmlArgs,
  );
  console.log(
    `Uploaded refreshed index.html to s3://${bucket}/releases/${opts.slug}/ (tag=${tag}).`,
  );
}

function runFullSync(opts) {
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

  const { bucket, s3Cp } = createR2Uploader();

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
  // Upload downloads.json before latest.json so Windows portable clients never
  // see a new version in latest.json before its matching downloads.json exists.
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

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.refreshPageFromUrl) {
    await runRefreshPageFromUrl(opts);
    return;
  }
  runFullSync(opts);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
