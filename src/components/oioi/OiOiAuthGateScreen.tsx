import {
  useCallback,
  useEffect,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { getVersion } from "@tauri-apps/api/app";
import {
  Activity,
  Cpu,
  Loader2,
  Lock,
  Moon,
  MoreHorizontal,
  RefreshCw,
  ShieldCheck,
  Sun,
} from "lucide-react";
import { useTheme } from "@/components/theme-provider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { OiOiEnvCheckDialog } from "@/components/oioi/OiOiEnvCheckDialog";
import {
  setOiOiModelSyncContext,
  syncManagedCodexModelsFromPlaza,
} from "@/components/oioi/oioiModelPlazaSync";
import { APP_DISPLAY_NAME, applyEditionBrand } from "@/config/edition";
import {
  OIOI_LOGIN_CANCELLED_CODE,
  OIOI_ORIGIN_PRESETS,
  oioiAccountApi,
  type OiOiBootstrapView,
} from "@/lib/api/oioiAccount";
import { DRAG_REGION_ATTR, DRAG_REGION_STYLE, isMac } from "@/lib/platform";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import oioiLogo from "@/assets/icons/logo.png";

const NO_DRAG: CSSProperties = { WebkitAppRegion: "no-drag" } as CSSProperties;
const NO_DRAG_ATTR = { "data-tauri-no-drag": true } as const;

export interface OiOiAuthGateScreenProps {
  checkingSession: boolean;
  initialOrigin?: string;
  onAuthenticated: (bootstrap: OiOiBootstrapView) => void;
  windowControls?: ReactNode;
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) return err.message;
  if (typeof err === "string" && err.trim()) return err;
  return fallback;
}

export function OiOiAuthGateScreen({
  checkingSession,
  initialOrigin,
  onAuthenticated,
  windowControls,
}: OiOiAuthGateScreenProps) {
  const { t } = useTranslation();
  const { theme, setTheme } = useTheme();
  const macOS = isMac();
  const dragRegionAttr = windowControls
    ? { "data-tauri-drag-region": true }
    : DRAG_REGION_ATTR;

  const [originInput, setOriginInput] = useState(
    initialOrigin?.trim() || OIOI_ORIGIN_PRESETS[0].value,
  );
  const [showOriginPicker, setShowOriginPicker] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [envCheckOpen, setEnvCheckOpen] = useState(false);
  const [appVersion, setAppVersion] = useState<string | null>(null);

  useEffect(() => {
    if (initialOrigin?.trim()) {
      setOriginInput(initialOrigin.trim());
    }
  }, [initialOrigin]);

  useEffect(() => {
    let active = true;
    void Promise.resolve(getVersion?.())
      .then((version) => {
        if (active && typeof version === "string" && version.trim()) {
          setAppVersion(version.trim());
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const isCurrentlyDark =
    theme === "dark" ||
    (theme === "system" &&
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-color-scheme: dark)").matches);

  const handleToggleTheme = () => {
    setTheme(isCurrentlyDark ? "light" : "dark");
  };

  const handleLogin = useCallback(async () => {
    setLoggingIn(true);
    setLoginError(null);
    toast.info(t("oioiAuthGate.launchingBrowserToast"));
    try {
      const data = await oioiAccountApi.login(
        import.meta.env.DEV ? originInput : undefined,
      );
      setOiOiModelSyncContext({
        currentGroup: data.account.currentGroup,
        defaultModel: data.defaultModel,
        models: data.models,
        baseUrl: data.baseUrl,
      });
      const syncRes = await syncManagedCodexModelsFromPlaza({
        currentGroup: data.account.currentGroup,
        currentModel: data.currentModel,
        bootstrapDefaultModel: data.defaultModel,
        bootstrapModels: data.models,
        baseUrl: data.baseUrl,
        preserveActiveProvider: false,
        force: true,
      }).catch(() => null);
      const nextData =
        syncRes?.synced && syncRes.currentModel
          ? { ...data, currentModel: syncRes.currentModel }
          : data;
      toast.success(t("oioiAuthGate.loginSuccessToast"));
      onAuthenticated(nextData);
    } catch (err) {
      const rawMsg = errorMessage(err, t("oioiAccount.retrySync"));
      if (rawMsg.includes(OIOI_LOGIN_CANCELLED_CODE)) {
        return;
      }
      setLoginError(rawMsg);
      toast.error(rawMsg);
    } finally {
      setLoggingIn(false);
    }
  }, [onAuthenticated, originInput, t]);

  const handleReopenAuth = useCallback(async () => {
    try {
      const reopened =
        typeof oioiAccountApi.reopenLogin === "function"
          ? await oioiAccountApi.reopenLogin()
          : false;
      if (reopened) {
        toast.info(t("oioiAuthGate.reopenedToast"));
        return;
      }
    } catch {
      // Fallback below starts a new OAuth attempt if reopen fails
    }
    if (!loggingIn) {
      void handleLogin();
    }
  }, [handleLogin, loggingIn, t]);

  const handleCancelAuth = useCallback(async () => {
    if (typeof oioiAccountApi.cancelLogin === "function") {
      await oioiAccountApi.cancelLogin().catch(() => false);
    }
    setLoggingIn(false);
    setLoginError(null);
    toast.info(t("oioiAuthGate.cancelledToast"));
  }, [t]);

  const statusLabel = checkingSession
    ? t("oioiAuthGate.statusChecking")
    : loggingIn
      ? t("oioiAuthGate.statusWaiting")
      : t("oioiAuthGate.statusLoggedOut");

  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-white text-[#111111] antialiased transition-colors duration-300 selection:bg-blue-600 selection:text-white dark:bg-[#0a0a0a] dark:text-[#f5f5f5]">
      {/* Dynamic Aurora Silk Background */}
      <div
        id="codex-ambient-bg"
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 z-0 h-[78vh] min-h-[560px] select-none overflow-hidden"
      >
        <div className="absolute inset-0 bg-gradient-to-br from-[#c7d6ff]/70 via-[#eef2ff]/65 to-[#ddd6fe]/65 dark:from-[#0f172a]/70 dark:via-[#0a0a0a]/40 dark:to-[#1e1b4b]/60" />
        <div className="codex-blob codex-blob-left" />
        <div className="codex-blob codex-blob-right" />
        <div className="codex-blob codex-blob-bottom" />
        <div className="codex-silk-wave" />
        <div className="codex-silk-wave-2" />
        <div className="codex-blob codex-blob-center" />
        <div className="absolute inset-x-0 bottom-0 h-44 bg-gradient-to-b from-transparent via-white/75 to-white dark:via-[#0a0a0a]/75 dark:to-[#0a0a0a]" />
      </div>

      {/* Main Window Shell */}
      <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden bg-transparent">
        {/* Top Window Header */}
        <header className="shrink-0 border-b border-black/[0.06] bg-white/55 backdrop-blur-md dark:border-white/[0.08] dark:bg-[#0a0a0a]/60">
          <div
            className={cn(
              "flex h-14 items-center justify-between gap-3",
              macOS ? "pe-4 ps-[84px] sm:pe-6" : "px-4 sm:px-6",
            )}
            {...dragRegionAttr}
            style={DRAG_REGION_STYLE as CSSProperties}
          >
            <div
              className="flex min-w-0 items-center gap-3"
              {...dragRegionAttr}
              style={DRAG_REGION_STYLE as CSSProperties}
            >
              {macOS ? (
                <div
                  aria-hidden="true"
                  className="hidden h-4 w-px shrink-0 bg-black/[0.08] dark:bg-white/10 sm:block"
                />
              ) : null}

              <div className="flex shrink-0 items-center gap-2">
                <img
                  src={oioiLogo}
                  alt={APP_DISPLAY_NAME}
                  className="h-7 w-7 shrink-0 rounded-full object-cover shadow-sm ring-1 ring-white/30"
                />
                <span className="text-sm font-bold tracking-tight text-[#111111] dark:text-white sm:text-[15px]">
                  {APP_DISPLAY_NAME}
                </span>
              </div>

              <div
                id="topbar-status-pill"
                style={NO_DRAG}
                {...NO_DRAG_ATTR}
                className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-blue-200/80 bg-blue-50/90 px-3 py-1 text-xs font-medium text-blue-600 transition-all dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300"
              >
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-blue-500"
                />
                <span className="truncate">{statusLabel}</span>
              </div>
            </div>

            <div
              className="flex shrink-0 items-center gap-1.5 sm:gap-2"
              style={NO_DRAG}
              {...NO_DRAG_ATTR}
            >
              <button
                type="button"
                onClick={handleToggleTheme}
                aria-label={t("oioiShell.toggleTheme")}
                title={t("oioiShell.toggleTheme")}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[#5d5d5d] transition-colors hover:bg-black/[0.05] hover:text-[#111111] dark:text-[#a3a3a3] dark:hover:bg-white/[0.08] dark:hover:text-white"
              >
                {isCurrentlyDark ? (
                  <Sun className="h-4 w-4" strokeWidth={1.9} />
                ) : (
                  <Moon className="h-4 w-4" strokeWidth={1.9} />
                )}
              </button>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label={t("oioiShell.moreOptions")}
                    title={t("oioiShell.moreOptions")}
                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[#5d5d5d] transition-colors hover:bg-black/[0.05] hover:text-[#111111] dark:text-[#a3a3a3] dark:hover:bg-white/[0.08] dark:hover:text-white"
                  >
                    <MoreHorizontal className="h-4 w-4" strokeWidth={2} />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-[180px]">
                  <DropdownMenuItem
                    onSelect={() => setEnvCheckOpen(true)}
                    className="gap-2"
                  >
                    <Activity className="h-3.5 w-3.5 opacity-75" />
                    <span>{t("oioiAccount.envCheck")}</span>
                  </DropdownMenuItem>
                  {import.meta.env.DEV ? (
                    <DropdownMenuItem
                      onSelect={() => setShowOriginPicker((v) => !v)}
                    >
                      <span>{t("oioiAccount.environment")}</span>
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem
                    onSelect={() =>
                      toast.info(
                        applyEditionBrand(
                          t("oioiAuthGate.versionToast", {
                            version: appVersion || "0.0.0",
                          }),
                        ),
                      )
                    }
                  >
                    <span>{t("oioiAuthGate.versionInfoMenu")}</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              {!macOS && windowControls ? (
                <div className="ms-1 flex shrink-0 items-center gap-1">
                  {windowControls}
                </div>
              ) : null}
            </div>
          </div>
        </header>

        {/* Main Center Stage */}
        <main
          id="oauth-login-screen"
          className="view-fade relative flex h-full min-h-0 flex-1 flex-col justify-between overflow-hidden bg-transparent"
        >
          <div className="fit-compact-stage relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center gap-5 px-4 py-4 sm:gap-6 sm:px-8">
            {/* Brand Emblem & Title */}
            <div className="flex max-w-xl flex-col items-center space-y-3 text-center">
              <div className="relative">
                <div className="absolute -inset-2 rounded-full bg-blue-500/20 blur-lg dark:bg-blue-500/30" />
                <img
                  src={oioiLogo}
                  alt={APP_DISPLAY_NAME}
                  className="relative h-14 w-14 rounded-full object-cover shadow-lg shadow-blue-500/30 ring-4 ring-white dark:ring-[#121215] sm:h-16 sm:w-16"
                />
              </div>

              <div className="inline-flex items-center gap-1.5 rounded-full border border-blue-200/80 bg-white/90 px-3 py-1 text-[11px] font-semibold text-blue-600 shadow-sm dark:border-blue-500/30 dark:bg-white/[0.06] dark:text-blue-300">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                <span>
                  {applyEditionBrand(t("oioiAuthGate.securityBadge"))}
                </span>
              </div>

              <div className="space-y-1.5">
                <h1 className="text-[clamp(1.45rem,2.6vw,2.1rem)] font-bold leading-tight tracking-tight text-[#0f172a] dark:text-white">
                  {t("oioiAuthGate.title")}
                </h1>
                <p className="text-xs leading-relaxed text-[#475569] dark:text-[#94a3b8] sm:text-[13.5px]">
                  {t("oioiAuthGate.subtitle")}
                </p>
              </div>
            </div>

            {/* OAuth Action Area */}
            <div className="flex min-h-[82px] w-full max-w-[360px] flex-col justify-center">
              {checkingSession ? (
                <div className="flex items-center justify-center gap-2 rounded-2xl border border-black/[0.06] bg-white/80 px-4 py-3 text-xs font-medium text-[#475569] backdrop-blur-md dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#cbd5e1]">
                  <RefreshCw className="h-4 w-4 animate-spin" />
                  <span>{t("oioiAccount.checkingSession")}</span>
                </div>
              ) : loggingIn ? (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-center gap-2 rounded-2xl border border-blue-200/80 bg-blue-50/85 px-3.5 py-2.5 text-xs font-semibold text-blue-700 dark:border-blue-500/25 dark:bg-blue-500/10 dark:text-blue-300">
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                    <span className="truncate">
                      {t("oioiAuthGate.waitingBanner")}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => void handleReopenAuth()}
                      className="h-9 cursor-pointer rounded-full bg-[#111111] text-xs font-semibold text-white transition-opacity hover:opacity-90 dark:bg-white dark:text-[#111111]"
                    >
                      {t("oioiAuthGate.reopenAuthButton")}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCancelAuth()}
                      className="h-9 cursor-pointer rounded-full bg-[#f4f4f5] text-xs font-medium text-[#444] transition-colors hover:bg-black/[0.08] dark:bg-[#232328] dark:text-[#ccc] dark:hover:bg-white/[0.12]"
                    >
                      {t("oioiAuthGate.cancelAuthButton")}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={() => void handleLogin()}
                    className="group relative inline-flex h-12 w-full cursor-pointer items-center justify-center rounded-full border border-black/10 bg-[#111111] px-5 text-sm font-semibold text-white shadow-[0_12px_28px_-8px_rgba(15,23,42,0.35)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#262626] active:translate-y-0 dark:border-white/20 dark:bg-black dark:hover:bg-[#1a1a1a]"
                  >
                    <span>{t("oioiAuthGate.loginCta")}</span>
                  </button>

                  <p className="text-center text-[11px] text-[#64748b] dark:text-[#8e8e93]">
                    {t("oioiAuthGate.loginCaption")}
                  </p>
                </div>
              )}

              {loginError ? (
                <div
                  role="alert"
                  className="mt-2.5 rounded-2xl border border-destructive/30 bg-destructive/10 px-3.5 py-2 text-center text-xs text-destructive"
                >
                  {loginError}
                </div>
              ) : null}

              {import.meta.env.DEV && showOriginPicker ? (
                <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 rounded-2xl border border-black/[0.08] bg-white/85 p-2.5 backdrop-blur-md dark:border-white/[0.12] dark:bg-[#161822]/90">
                  <span className="text-[11px] text-[#64748b] dark:text-[#94a3b8]">
                    {t("oioiAccount.originLabel")}
                  </span>
                  {OIOI_ORIGIN_PRESETS.map((preset) => (
                    <button
                      key={preset.value}
                      type="button"
                      onClick={() => setOriginInput(preset.value)}
                      disabled={loggingIn}
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors",
                        originInput === preset.value
                          ? "bg-[#111111] text-white dark:bg-white dark:text-[#111111]"
                          : "bg-black/[0.05] text-[#555] hover:text-[#111] dark:bg-white/10 dark:text-[#ccc]",
                      )}
                    >
                      {preset.label}
                    </button>
                  ))}
                  <Input
                    value={originInput}
                    onChange={(e) => setOriginInput(e.target.value)}
                    placeholder="https://oioiart.com"
                    className="h-7 w-full rounded-full border-black/[0.1] bg-white/90 px-3 text-[11px] dark:border-white/[0.12] dark:bg-[#1c1c1c]"
                    disabled={loggingIn}
                  />
                </div>
              ) : null}
            </div>

            {/* Three-Column Security & Capability Cards */}
            <div className="fit-hide-short grid w-full max-w-[820px] grid-cols-1 gap-2.5 sm:grid-cols-3 sm:gap-3.5">
              <div className="fit-compact-card flex items-center gap-3 rounded-2xl border border-black/[0.06] bg-white/80 p-3.5 shadow-[0_6px_24px_-14px_rgba(15,23,42,0.08)] backdrop-blur-md dark:border-white/[0.08] dark:bg-[#161822]/85 sm:flex-col sm:items-start sm:gap-2 sm:p-4">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400">
                  <ShieldCheck className="h-4 w-4" strokeWidth={2} />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#111111] dark:text-white sm:text-[13px]">
                    {t("oioiAuthGate.card1Title")}
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug text-[#64748b] dark:text-[#94a3b8]">
                    {t("oioiAuthGate.card1Desc")}
                  </p>
                </div>
              </div>

              <div className="fit-compact-card flex items-center gap-3 rounded-2xl border border-black/[0.06] bg-white/80 p-3.5 shadow-[0_6px_24px_-14px_rgba(15,23,42,0.08)] backdrop-blur-md dark:border-white/[0.08] dark:bg-[#161822]/85 sm:flex-col sm:items-start sm:gap-2 sm:p-4">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                  <Cpu className="h-4 w-4" strokeWidth={2} />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#111111] dark:text-white sm:text-[13px]">
                    {t("oioiAuthGate.card2Title")}
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug text-[#64748b] dark:text-[#94a3b8]">
                    {t("oioiAuthGate.card2DescPrefix")}
                    <span className="font-mono">~/.codex</span>
                    {t("oioiAuthGate.card2DescSuffix")}
                  </p>
                </div>
              </div>

              <div className="fit-compact-card flex items-center gap-3 rounded-2xl border border-black/[0.06] bg-white/80 p-3.5 shadow-[0_6px_24px_-14px_rgba(15,23,42,0.08)] backdrop-blur-md dark:border-white/[0.08] dark:bg-[#161822]/85 sm:flex-col sm:items-start sm:gap-2 sm:p-4">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
                  <Lock className="h-4 w-4" strokeWidth={2} />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#111111] dark:text-white sm:text-[13px]">
                    {t("oioiAuthGate.card3Title")}
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug text-[#64748b] dark:text-[#94a3b8]">
                    {t("oioiAuthGate.card3Desc")}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Bottom Service Status Footer */}
          <footer className="relative z-10 flex h-10 shrink-0 items-center justify-between gap-3 border-t border-black/[0.06] bg-white/60 px-4 text-[11px] text-[#64748b] backdrop-blur-md dark:border-white/[0.08] dark:bg-[#0a0a0a]/65 dark:text-[#94a3b8] sm:px-6">
            <div className="inline-flex min-w-0 items-center gap-2">
              <span
                aria-hidden="true"
                className="h-2 w-2 shrink-0 rounded-full bg-emerald-500"
              />
              <span className="truncate">
                {t("oioiAuthGate.footerServiceReady")}
              </span>
            </div>
            <div className="inline-flex shrink-0 items-center gap-2.5 font-mono">
              <span className="hidden sm:inline">PKCE · TLS</span>
              {appVersion ? <span>{`v${appVersion}`}</span> : null}
            </div>
          </footer>
        </main>
      </div>

      <OiOiEnvCheckDialog
        open={envCheckOpen}
        onOpenChange={setEnvCheckOpen}
        authenticated={false}
      />
    </div>
  );
}
