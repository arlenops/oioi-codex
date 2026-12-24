import type {
  OiOiBootstrapView,
  OiOiCodexPlan,
  OiOiSessionView,
} from "@/lib/api/oioiAccount";

export const OIOI_ACCOUNT_PANEL_CACHE_STORAGE_KEY =
  "oioi-codex:account-panel-snapshot:v1";

const OIOI_ACCOUNT_PANEL_CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export interface OiOiAccountPanelSnapshot {
  version: 1;
  savedAt: number;
  session: OiOiSessionView;
  bootstrap: OiOiBootstrapView;
  plansByNewapiId: Record<number, OiOiCodexPlan>;
  plansLoaded: boolean;
  zhLaunchEnabled: boolean;
  selectedSubId: number | null;
  launchProject: "codex" | "workbuddy";
  lastStatusRefreshAt: number;
}

export type InitialSnapshotSource = "memory" | "prop" | "storage" | "none";

export interface ResolvedInitialSnapshot {
  snapshot: OiOiAccountPanelSnapshot | null;
  source: InitialSnapshotSource;
}

let memorySnapshot: OiOiAccountPanelSnapshot | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidSnapshot(value: unknown): value is OiOiAccountPanelSnapshot {
  if (!isRecord(value)) return false;
  if (value.version !== 1) return false;
  if (typeof value.savedAt !== "number" || !Number.isFinite(value.savedAt)) {
    return false;
  }
  const ageMs = Date.now() - value.savedAt;
  if (ageMs < -60_000 || ageMs > OIOI_ACCOUNT_PANEL_CACHE_MAX_AGE_MS) {
    return false;
  }

  const session = value.session;
  const bootstrap = value.bootstrap;
  if (!isRecord(session) || session.authenticated !== true) return false;
  if (!isRecord(bootstrap)) return false;

  const user = bootstrap.user;
  const account = bootstrap.account;
  const balance = bootstrap.balance;
  if (!isRecord(user) || typeof user.id !== "number" || user.id <= 0) {
    return false;
  }
  if (!isRecord(account) || !isRecord(balance)) return false;
  if (!isRecord(value.plansByNewapiId)) return false;
  if (typeof value.plansLoaded !== "boolean") return false;
  if (typeof value.zhLaunchEnabled !== "boolean") return false;
  if (value.selectedSubId !== null && typeof value.selectedSubId !== "number") {
    return false;
  }
  if (value.launchProject !== "codex" && value.launchProject !== "workbuddy") {
    return false;
  }
  if (
    typeof value.lastStatusRefreshAt !== "number" ||
    !Number.isFinite(value.lastStatusRefreshAt)
  ) {
    return false;
  }
  return true;
}

function persistSnapshot(snapshot: OiOiAccountPanelSnapshot): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      OIOI_ACCOUNT_PANEL_CACHE_STORAGE_KEY,
      JSON.stringify(snapshot),
    );
  } catch {
    // 忽略存储空间不足或禁用 localStorage 的场景
  }
}

export function readPersistedOiOiAccountPanelSnapshot(): OiOiAccountPanelSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(
      OIOI_ACCOUNT_PANEL_CACHE_STORAGE_KEY,
    );
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isValidSnapshot(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function buildSnapshotFromBootstrap(
  bootstrap: OiOiBootstrapView,
): OiOiAccountPanelSnapshot {
  const nowMs = Date.now();
  return {
    version: 1,
    savedAt: nowMs,
    session: {
      authenticated: true,
      origin: bootstrap.origin,
      user: bootstrap.user,
    },
    bootstrap,
    plansByNewapiId: {},
    plansLoaded: false,
    zhLaunchEnabled: false,
    selectedSubId: null,
    launchProject: "codex",
    lastStatusRefreshAt: nowMs,
  };
}

export function resolveInitialOiOiAccountPanelSnapshot(
  initialBootstrap?: OiOiBootstrapView | null,
): ResolvedInitialSnapshot {
  if (memorySnapshot && isValidSnapshot(memorySnapshot)) {
    return { snapshot: memorySnapshot, source: "memory" };
  }
  if (initialBootstrap && initialBootstrap.user?.id > 0) {
    return {
      snapshot: buildSnapshotFromBootstrap(initialBootstrap),
      source: "prop",
    };
  }
  const persisted = readPersistedOiOiAccountPanelSnapshot();
  if (persisted) {
    memorySnapshot = persisted;
    return { snapshot: persisted, source: "storage" };
  }
  return { snapshot: null, source: "none" };
}

export function saveOiOiAccountPanelSnapshot(
  data: Omit<OiOiAccountPanelSnapshot, "version" | "savedAt">,
): void {
  if (!data.session.authenticated || !(data.bootstrap.user?.id > 0)) {
    return;
  }
  const snapshot: OiOiAccountPanelSnapshot = {
    version: 1,
    savedAt: Date.now(),
    ...data,
  };
  memorySnapshot = snapshot;
  persistSnapshot(snapshot);
}

export function seedOiOiAccountPanelSnapshotFromBootstrap(
  data: OiOiBootstrapView,
): void {
  if (!(data.user?.id > 0)) return;
  const snapshot = buildSnapshotFromBootstrap(data);
  memorySnapshot = snapshot;
  persistSnapshot(snapshot);
}

export function clearOiOiAccountPanelSnapshot(): void {
  memorySnapshot = null;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(OIOI_ACCOUNT_PANEL_CACHE_STORAGE_KEY);
  } catch {
    // 忽略清理 localStorage 时的异常
  }
}

export function resetMemoryOiOiAccountPanelSnapshotForTest(): void {
  memorySnapshot = null;
}
