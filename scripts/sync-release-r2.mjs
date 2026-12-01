#!/usr/bin/env node

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const DEFAULT_R2_PUBLIC_BASE =
  "https://pub-4a30cfbbef82430b9de665c1f4724e25.r2.dev";
const DEFAULT_REPO = "arlenops/oioi-codex";

function parseArgs(argv) {
  const opts = {
    assetsDir: "release-assets",
    outDir: "",
    tag: "",
    r2PublicBase: DEFAULT_R2_PUBLIC_BASE,
    repo: DEFAULT_REPO,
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
      case "--r2-public-base":
        opts.r2PublicBase = next();
        break;
      case "--repo":
        opts.repo = next();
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

  const version = opts.tag.replace(/^v/, "");
  const pubDate = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const versionPrefixUrl = `${opts.r2PublicBase}/releases/oioi-codex/${encodeURIComponent(opts.tag)}`;

  const platforms = {};
  const downloads = {};
  const uploadableAssets = [];

  for (const name of files) {
    if (name === "latest.json" || name === "downloads.json") {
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

  const downloadsManifest = {
    version,
    tag: opts.tag,
    pub_date: pubDate,
    cdn_base: opts.r2PublicBase,
    release_page: `https://github.com/${opts.repo}/releases/tag/${encodeURIComponent(opts.tag)}`,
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

  console.log(
    `Generated R2 manifests in ${outDir}: ${Object.keys(platforms).length} updater platform(s), ${Object.keys(downloads).length} download artifact(s).`,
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
    s3Cp(fullPath, `s3://${bucket}/releases/oioi-codex/${opts.tag}/${name}`, [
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
    `s3://${bucket}/releases/oioi-codex/${opts.tag}/latest.json`,
    jsonArgs,
  );
  s3Cp(
    r2LatestPath,
    `s3://${bucket}/releases/oioi-codex/latest.json`,
    jsonArgs,
  );
  s3Cp(
    downloadsPath,
    `s3://${bucket}/releases/oioi-codex/${opts.tag}/downloads.json`,
    jsonArgs,
  );
  s3Cp(
    downloadsPath,
    `s3://${bucket}/releases/oioi-codex/downloads.json`,
    jsonArgs,
  );
  console.log(
    `Uploaded ${uploadableAssets.length} release assets and R2 manifests to s3://${bucket}/releases/oioi-codex/.`,
  );
}

main();
