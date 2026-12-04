export function normalizeR2Endpoint(
  rawEndpoint: string,
  bucket?: string,
): string;

export function parseAppcastXml(xml: string): {
  shortVersionString: string;
  buildVersion: string | null;
  minOs: string | null;
  hardwareRequirements: string | null;
  pubDate: string | null;
};

export function parseWindowsStoreUpdateJson(jsonText: string): {
  releaseVersion: string;
  buildVersion: string | null;
  packageIdentity: string | null;
  storeProductId: string | null;
};

export function parseAppxManifestXml(xml: string): {
  name: string;
  version: string;
  processorArchitecture: string | null;
};

export function parseHttpHeaders(rawHeaders: string): {
  statusCode: number;
  etag: string | null;
  contentLength: number | null;
  lastModified: string | null;
  contentType: string | null;
};

export function shouldSkipPlatformSync(
  existingEntry: unknown,
  probe: {
    version: string;
    etag: string | null;
    contentLength: number | null;
  },
  force?: boolean,
): boolean;

export function validateInstallerBuffer(
  kind: "dmg" | "msix",
  headBytes: Uint8Array,
  tailBytes: Uint8Array,
  totalSize: number,
  expectedSize?: number | null,
  options?: { minBytes?: number; maxBytes?: number },
): void;

export interface ChatGptManifestEntry {
  version: string;
  filename: string;
  url: string;
  size: number;
  sha256: string;
  contentType?: string;
  minOs?: string;
  upstreamEtag?: string;
  upstreamLastModified?: string;
  updatedAt?: string;
}

export function buildManifest(params: {
  existingManifest?: unknown;
  updatedEntries?: Record<string, ChatGptManifestEntry>;
  r2PublicBase?: string;
  nowIso?: string;
}): {
  schemaVersion: number;
  updatedAt: string;
  cdnBase: string;
  officialDownloadUrl: string;
  platforms: Record<string, ChatGptManifestEntry>;
};
