import { describe, expect, it } from "vitest";
import {
  buildManifest,
  normalizeR2Endpoint,
  parseAppcastXml,
  parseAppxManifestXml,
  parseHttpHeaders,
  parseWindowsStoreUpdateJson,
  shouldSkipPlatformSync,
  validateInstallerBuffer,
} from "../../scripts/sync-chatgpt-r2.mjs";

const SAMPLE_SHA =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("sync-chatgpt-r2 helpers", () => {
  it("normalizes R2 endpoint by trimming trailing slash and bucket suffix", () => {
    expect(
      normalizeR2Endpoint(
        "https://abc.r2.cloudflarestorage.com/my-bucket/",
        "my-bucket",
      ),
    ).toBe("https://abc.r2.cloudflarestorage.com");
    expect(
      normalizeR2Endpoint("https://abc.r2.cloudflarestorage.com/", "my-bucket"),
    ).toBe("https://abc.r2.cloudflarestorage.com");
  });

  it("parses Sparkle appcast XML first item metadata", () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle" version="2.0">
  <channel>
    <item>
      <title>26.1123.101703</title>
      <pubDate>Thu, 03 Dec 2026 03:13:33 +0000</pubDate>
      <sparkle:version>33106</sparkle:version>
      <sparkle:shortVersionString>26.1123.101703</sparkle:shortVersionString>
      <sparkle:minimumSystemVersion>13.0</sparkle:minimumSystemVersion>
      <sparkle:hardwareRequirements>arm64</sparkle:hardwareRequirements>
    </item>
    <item>
      <sparkle:shortVersionString>26.1123.92249</sparkle:shortVersionString>
    </item>
  </channel>
</rss>`;
    expect(parseAppcastXml(xml)).toEqual({
      shortVersionString: "26.1123.101703",
      buildVersion: "33106",
      minOs: "13.0",
      hardwareRequirements: "arm64",
      pubDate: "Thu, 03 Dec 2026 03:13:33 +0000",
    });
  });

  it("parses windows-store-update.json and AppxManifest.xml", () => {
    const winInfo = parseWindowsStoreUpdateJson(
      JSON.stringify({
        schemaVersion: 1,
        buildVersion: "26.1123.13983.0",
        storeProductId: "9PLM9XGG6VKS",
        packageIdentity: "OpenAI.Codex",
        releaseVersion: "26.1123.101703",
      }),
    );
    expect(winInfo).toEqual({
      releaseVersion: "26.1123.101703",
      buildVersion: "26.1123.13983.0",
      packageIdentity: "OpenAI.Codex",
      storeProductId: "9PLM9XGG6VKS",
    });

    const manifest = `<?xml version="1.0" encoding="utf-8"?>
<Package>
  <Identity Name="OpenAI.Codex" Publisher="CN=OpenAI" Version="26.1123.13983.0" ProcessorArchitecture="x64" />
</Package>`;
    expect(parseAppxManifestXml(manifest)).toEqual({
      name: "OpenAI.Codex",
      version: "26.1123.13983.0",
      processorArchitecture: "x64",
    });
  });

  it("parses HTTP response headers using the final hop block", () => {
    const raw = [
      "HTTP/1.1 302 Found",
      "Location: https://cdn.example.com/file.msix",
      "",
      "HTTP/2 200 ",
      "content-type: application/vnd.ms-appx",
      "content-length: 735827743",
      'etag: "0x8DF5102A3F89FAB"',
      "last-modified: Thu, 03 Dec 2026 05:59:49 GMT",
      "",
    ].join("\r\n");

    expect(parseHttpHeaders(raw)).toEqual({
      statusCode: 200,
      etag: '"0x8DF5102A3F89FAB"',
      contentLength: 735827743,
      lastModified: "Thu, 03 Dec 2026 05:59:49 GMT",
      contentType: "application/vnd.ms-appx",
    });
  });

  it("skips sync only when version, etag, size, url, and sha256 match and force is false", () => {
    const existing = {
      version: "26.1123.101703",
      url: "https://pub.example.r2.dev/releases/chatgpt-desktop/26.1123.101703/ChatGPT-macos-arm64.dmg",
      size: 524750111,
      sha256: SAMPLE_SHA,
      upstreamEtag: '"0x123"',
    };
    const probe = {
      version: "26.1123.101703",
      etag: '"0x123"',
      contentLength: 524750111,
    };

    expect(shouldSkipPlatformSync(existing, probe, false)).toBe(true);
    expect(shouldSkipPlatformSync(existing, probe, true)).toBe(false);
    expect(
      shouldSkipPlatformSync(existing, { ...probe, etag: '"0x999"' }, false),
    ).toBe(false);
    expect(
      shouldSkipPlatformSync({ ...existing, sha256: "bad" }, probe, false),
    ).toBe(false);
  });

  it("validates DMG koly trailer and MSIX PK header and rejects HTML error payloads", () => {
    const dmgHead = Buffer.from([0x78, 0xda, 0x00, 0x01, 0x02, 0x03]);
    const dmgTail = Buffer.concat([
      Buffer.from("koly", "ascii"),
      Buffer.alloc(508),
    ]);
    expect(() =>
      validateInstallerBuffer("dmg", dmgHead, dmgTail, 30 * 1024 * 1024, null),
    ).not.toThrow();

    const htmlHead = Buffer.from("<html><body>403</body></html>", "utf8");
    expect(() =>
      validateInstallerBuffer("dmg", htmlHead, dmgTail, 30 * 1024 * 1024),
    ).toThrow(/HTML\/XML/);

    expect(() =>
      validateInstallerBuffer(
        "dmg",
        dmgHead,
        Buffer.alloc(512),
        30 * 1024 * 1024,
      ),
    ).toThrow(/koly/);

    const msixHead = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x2d, 0x00]);
    expect(() =>
      validateInstallerBuffer(
        "msix",
        msixHead,
        Buffer.alloc(512),
        30 * 1024 * 1024,
        30 * 1024 * 1024,
      ),
    ).not.toThrow();

    expect(() =>
      validateInstallerBuffer("msix", dmgHead, Buffer.alloc(512), 1024),
    ).toThrow(/smaller than minimum/);

    expect(() =>
      validateInstallerBuffer(
        "msix",
        msixHead,
        Buffer.alloc(512),
        30 * 1024 * 1024,
        31 * 1024 * 1024,
      ),
    ).toThrow(/size mismatch/);
  });

  it("merges updated entries into existing manifest while preserving unchanged platforms", () => {
    const manifest = buildManifest({
      existingManifest: {
        schemaVersion: 1,
        platforms: {
          "windows-x64": {
            version: "26.1120.1",
            filename: "ChatGPT-windows-x64.msix",
            url: "https://cdn.example.com/win-x64.msix",
            size: 700,
            sha256: SAMPLE_SHA,
          },
        },
      },
      updatedEntries: {
        "macos-arm64": {
          version: "26.1123.101703",
          filename: "ChatGPT-macos-arm64.dmg",
          url: "https://cdn.example.com/mac.dmg",
          size: 500,
          sha256: SAMPLE_SHA,
        },
      },
      r2PublicBase: "https://cdn.example.com/",
      nowIso: "2026-12-04T05:00:00Z",
    });

    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.cdnBase).toBe("https://cdn.example.com");
    expect(Object.keys(manifest.platforms)).toEqual([
      "macos-arm64",
      "windows-x64",
    ]);
    expect(manifest.platforms["windows-x64"].version).toBe("26.1120.1");
    expect(manifest.platforms["macos-arm64"].version).toBe("26.1123.101703");
  });
});
