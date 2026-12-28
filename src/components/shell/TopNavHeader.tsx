import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  BookOpen,
  ChartColumn,
  Clock,
  Cpu,
  Download,
  KeyRound,
  Layers,
  MessageSquareText,
  Moon,
  MoreHorizontal,
  Search,
  Server,
  Settings,
  Sun,
  X,
} from "lucide-react";
import type { GlobalPage, View } from "@/lib/navigation";
import { isAppPage } from "@/lib/navigation";
import { useTheme } from "@/components/theme-provider";
import { useUpdate } from "@/contexts/UpdateContext";
import { useMoneyFormat } from "@/hooks/useMoneyFormat";
import { useSettingsQuery } from "@/lib/query";
import { useSidebarStatus } from "@/hooks/useSidebarStatus";
import {
  fmtInt,
  formatHitRatePercent,
  formatTokensCompact,
  getLocaleFromLanguage,
  getResolvedLang,
  resolveSidebarToday,
  type SidebarTodayItem,
} from "@/components/usage/format";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { HoverTip } from "@/components/ui/hover-tip";
import { DRAG_REGION_ATTR, DRAG_REGION_STYLE, isMac } from "@/lib/platform";
import { APP_DISPLAY_NAME } from "@/config/edition";
import { cn } from "@/lib/utils";
import oioiLogo from "@/assets/icons/logo.png";

const NO_DRAG: CSSProperties = { WebkitAppRegion: "no-drag" } as CSSProperties;
const NO_DRAG_ATTR = { "data-tauri-no-drag": true } as const;

export interface TopNavHeaderProps {
  view: View;
  onSelectStart: () => void;
  onSelectPage: (page: GlobalPage | "settings") => void;
  onConnectionStatusSlot?: (node: HTMLDivElement | null) => void;
  searchOpen: boolean;
  onSearchOpenChange: (open: boolean) => void;
  searchTerm: string;
  onSearchTermChange: (value: string) => void;
  onAddProvider?: () => void;
  showAdvancedModes: boolean;
  onToggleAdvancedModes: () => void;
  onOpenConfigDir: () => void;
  onOpenUpdate: () => void;
  unreadPortalCount?: number;
  windowControls?: ReactNode;
}

function CodexBrandMark({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="currentColor"
      fillRule="evenodd"
      aria-hidden="true"
    >
      <path d="M21.55 10.004a5.416 5.416 0 00-.478-4.501c-1.217-2.09-3.662-3.166-6.05-2.66A5.59 5.59 0 0010.831 1C8.39.995 6.224 2.546 5.473 4.838A5.553 5.553 0 001.76 7.496a5.487 5.487 0 00.691 6.5 5.416 5.416 0 00.477 4.502c1.217 2.09 3.662 3.165 6.05 2.66A5.586 5.586 0 0013.168 23c2.443.006 4.61-1.546 5.361-3.84a5.553 5.553 0 003.715-2.66 5.488 5.488 0 00-.693-6.497v.001zm-8.381 11.558a4.199 4.199 0 01-2.675-.954c.034-.018.093-.05.132-.074l4.44-2.53a.71.71 0 00.364-.623v-6.176l1.877 1.069c.02.01.033.029.036.05v5.115c-.003 2.274-1.87 4.118-4.174 4.123zM4.192 17.78a4.059 4.059 0 01-.498-2.763c.032.02.09.055.131.078l4.44 2.53c.225.13.504.13.73 0l5.42-3.088v2.138a.068.068 0 01-.027.057L9.9 19.288c-1.999 1.136-4.552.46-5.707-1.51h-.001zM3.023 8.216A4.15 4.15 0 015.198 6.41l-.002.151v5.06a.711.711 0 00.364.624l5.42 3.087-1.876 1.07a.067.067 0 01-.063.005l-4.489-2.559c-1.995-1.14-2.679-3.658-1.53-5.63h.001zm15.417 3.54l-5.42-3.088L14.896 7.6a.067.067 0 01.063-.006l4.489 2.557c1.998 1.14 2.683 3.662 1.529 5.633a4.163 4.163 0 01-2.174 1.807V12.38a.71.71 0 00-.363-.623zm1.867-2.773a6.04 6.04 0 00-.132-.078l-4.44-2.53a.731.731 0 00-.729 0l-5.42 3.088V7.325a.068.068 0 01.027-.057L14.1 4.713c2-1.137 4.555-.46 5.707 1.513.487.833.664 1.809.499 2.757h.001zm-11.741 3.81l-1.877-1.068a.065.065 0 01-.036-.051V6.559c.001-2.277 1.873-4.122 4.181-4.12.976 0 1.92.338 2.671.954-.034.018-.092.05-.131.073l-4.44 2.53a.71.71 0 00-.365.623l-.003 6.173v.002zm1.02-2.168L12 9.25l2.414 1.375v2.75L12 14.75l-2.415-1.375v-2.75z" />
    </svg>
  );
}

export function TopNavHeader({
  view,
  onSelectStart,
  onSelectPage,
  onConnectionStatusSlot,
  searchOpen,
  onSearchOpenChange,
  searchTerm,
  onSearchTermChange,
  onAddProvider,
  showAdvancedModes,
  onToggleAdvancedModes,
  onOpenConfigDir,
  onOpenUpdate,
  unreadPortalCount = 0,
  windowControls,
}: TopNavHeaderProps) {
  const { t, i18n } = useTranslation();
  const { theme, setTheme } = useTheme();
  const { hasUpdate } = useUpdate();
  const { moneyShort } = useMoneyFormat();
  const { data: settings } = useSettingsQuery();
  const { todayCost, todayTokens, todayRequests, todayHitRate } =
    useSidebarStatus();

  const searchInputRef = useRef<HTMLInputElement>(null);
  const macOS = isMac();
  const dragRegionAttr = windowControls
    ? { "data-tauri-drag-region": true }
    : DRAG_REGION_ATTR;
  const isStartPage = isAppPage(view);
  const showSearchControls = view === "providers";

  useEffect(() => {
    if (!searchOpen) return;
    const frame = requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [searchOpen]);

  const isCurrentlyDark =
    theme === "dark" ||
    (theme === "system" &&
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-color-scheme: dark)").matches);

  const handleToggleTheme = () => {
    setTheme(isCurrentlyDark ? "light" : "dark");
  };

  const locale = getLocaleFromLanguage(getResolvedLang(i18n));
  const todayValue = (item: SidebarTodayItem): string | null => {
    switch (item) {
      case "cost":
        return todayCost > 0 ? moneyShort(todayCost) : null;
      case "tokens":
        return todayTokens > 0
          ? formatTokensCompact(todayTokens, locale)
          : null;
      case "requests":
        return todayRequests > 0
          ? t("nav.todayRequests", { value: fmtInt(todayRequests, locale) })
          : null;
      case "hitRate":
        return todayRequests > 0
          ? t("nav.todayHitRate", { value: formatHitRatePercent(todayHitRate) })
          : null;
    }
  };
  const todayBadge = resolveSidebarToday(settings?.usageDisplay)
    .map(todayValue)
    .find((part): part is string => part != null);

  type NavTabItem = {
    key: "start" | GlobalPage | "settings";
    label: string;
    selected: boolean;
    icon: ReactNode;
    badge?: string;
    dot?: boolean;
    dotTone?: "emerald" | "red";
    onClick: () => void;
  };

  const navItems: NavTabItem[] = [
    {
      key: "start",
      label: t("nav.start"),
      selected: isStartPage,
      icon: <CodexBrandMark className="h-3.5 w-3.5 shrink-0" />,
      onClick: onSelectStart,
    },
    {
      key: "models",
      label: t("nav.models"),
      selected: view === "models",
      icon: <Cpu className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />,
      onClick: () => onSelectPage("models"),
    },
    {
      key: "api",
      label: t("nav.api"),
      selected: view === "api",
      icon: <KeyRound className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />,
      onClick: () => onSelectPage("api"),
    },
    {
      key: "mcp",
      label: "MCP",
      selected: view === "mcp",
      icon: <Server className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />,
      onClick: () => onSelectPage("mcp"),
    },
    {
      key: "skills",
      label: t("nav.skills"),
      selected: view === "skills" || view === "skillsDiscovery",
      icon: <Layers className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />,
      onClick: () => onSelectPage("skills"),
    },
    {
      key: "prompts",
      label: t("nav.prompts"),
      selected: view === "prompts",
      icon: <BookOpen className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />,
      onClick: () => onSelectPage("prompts"),
    },
    {
      key: "sessions",
      label: t("nav.sessions"),
      selected: view === "sessions",
      icon: <Clock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />,
      onClick: () => onSelectPage("sessions"),
    },
    {
      key: "usage",
      label: t("nav.usageShort"),
      selected: view === "usage",
      icon: <ChartColumn className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />,
      badge: todayBadge,
      onClick: () => onSelectPage("usage"),
    },
    {
      key: "tickets",
      label: t("nav.tickets"),
      selected: view === "tickets",
      icon: (
        <MessageSquareText className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
      ),
      dot: unreadPortalCount > 0,
      onClick: () => onSelectPage("tickets"),
    },
    {
      key: "settings",
      label: t("nav.settings"),
      selected: view === "settings",
      icon: <Settings className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />,
      onClick: () => onSelectPage("settings"),
    },
    {
      key: "update",
      label: t("nav.update"),
      selected: view === "update",
      icon: <Download className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />,
      dot: hasUpdate,
      dotTone: "red",
      onClick: () => onSelectPage("update"),
    },
  ];

  return (
    <header id="app-top-header" className="apple-header relative z-10 shrink-0">
      <a
        href="#main-content"
        className="absolute -start-[999px] top-2 z-20 rounded-control bg-surface px-2 py-1 text-caption shadow-v7-sm focus:start-2"
      >
        {t("nav.skipToContent")}
      </a>

      {/* Row 1: 窗口控制留白 + 品牌 + 实时状态胶囊 + 工具栏 */}
      <div
        id="app-top-header-row1"
        className={cn(
          "flex h-14 items-center gap-3",
          macOS ? "pe-5 ps-[92px] sm:pe-7" : "px-5 sm:px-7",
        )}
        {...dragRegionAttr}
        style={DRAG_REGION_STYLE as CSSProperties}
      >
        <div
          className="flex min-w-0 items-center gap-3.5"
          {...dragRegionAttr}
          style={DRAG_REGION_STYLE as CSSProperties}
        >
          {macOS && (
            <div
              aria-hidden="true"
              className="hidden h-4 w-px shrink-0 bg-black/[0.08] dark:bg-white/10 sm:block"
            />
          )}

          <button
            type="button"
            onClick={onSelectStart}
            style={NO_DRAG}
            {...NO_DRAG_ATTR}
            className="flex shrink-0 items-center gap-2 rounded-lg py-0.5 text-start focus-visible:outline-none"
          >
            <img
              src={oioiLogo}
              alt={APP_DISPLAY_NAME}
              className="h-7 w-7 shrink-0 rounded-full object-cover shadow-sm ring-1 ring-white/30"
            />
            <span className="text-sm font-semibold tracking-[-0.02em] text-[#1d1d1f] dark:text-white sm:text-[15px]">
              {APP_DISPLAY_NAME}
            </span>
          </button>

          {showSearchControls && (
            <div
              ref={onConnectionStatusSlot}
              style={NO_DRAG}
              {...NO_DRAG_ATTR}
              className="hidden min-w-0 items-center empty:hidden md:flex"
            />
          )}
        </div>

        <div
          {...dragRegionAttr}
          style={DRAG_REGION_STYLE as CSSProperties}
          className="flex-1 self-stretch"
        />

        <div
          className="flex shrink-0 items-center gap-1.5 sm:gap-2"
          style={NO_DRAG}
          {...NO_DRAG_ATTR}
        >
          {showSearchControls &&
            (searchOpen ? (
              <div className="flex items-center rounded-full border border-black/[0.08] bg-white/75 px-3 py-1 backdrop-blur-md transition-all dark:border-white/[0.14] dark:bg-white/[0.08]">
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchTerm}
                  onChange={(e) => onSearchTermChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      onSearchTermChange("");
                      onSearchOpenChange(false);
                    }
                  }}
                  placeholder={t("oioiShell.searchPlaceholder")}
                  aria-label={t("oioiShell.searchProviders")}
                  className="w-32 bg-transparent text-xs text-[#0d0d0d] placeholder:text-[#999] outline-none dark:text-white sm:w-44"
                />
                <button
                  type="button"
                  onClick={() => {
                    onSearchTermChange("");
                    onSearchOpenChange(false);
                  }}
                  className="ms-1 text-[#888] transition-colors hover:text-[#0d0d0d] dark:hover:text-white"
                  aria-label={t("oioiShell.closeSearch")}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <HoverTip content={t("oioiShell.searchProviders")}>
                <button
                  type="button"
                  onClick={() => onSearchOpenChange(true)}
                  aria-label={t("oioiShell.searchProviders")}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-[#5d5d5d] transition-colors hover:bg-black/[0.05] hover:text-[#0d0d0d] dark:text-[#a3a3a3] dark:hover:bg-white/[0.08] dark:hover:text-white"
                >
                  <Search className="h-4 w-4" strokeWidth={1.9} />
                </button>
              </HoverTip>
            ))}

          <HoverTip content={t("oioiShell.toggleTheme")}>
            <button
              type="button"
              onClick={handleToggleTheme}
              aria-label={t("oioiShell.toggleTheme")}
              className="flex h-8 w-8 items-center justify-center rounded-full text-[#5d5d5d] transition-colors hover:bg-black/[0.05] hover:text-[#0d0d0d] dark:text-[#a3a3a3] dark:hover:bg-white/[0.08] dark:hover:text-white"
            >
              {isCurrentlyDark ? (
                <Sun className="h-4 w-4" strokeWidth={1.9} />
              ) : (
                <Moon className="h-4 w-4" strokeWidth={1.9} />
              )}
            </button>
          </HoverTip>

          <DropdownMenu>
            <HoverTip content={t("oioiShell.moreOptions")}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={t("oioiShell.moreOptions")}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-[#5d5d5d] transition-colors hover:bg-black/[0.05] hover:text-[#0d0d0d] dark:text-[#a3a3a3] dark:hover:bg-white/[0.08] dark:hover:text-white"
                >
                  <MoreHorizontal className="h-4 w-4" strokeWidth={2} />
                </button>
              </DropdownMenuTrigger>
            </HoverTip>
            <DropdownMenuContent align="end" className="min-w-[190px]">
              {onAddProvider && (
                <DropdownMenuItem onSelect={onAddProvider}>
                  {t("oioiShell.addProvider")}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={onToggleAdvancedModes}>
                {showAdvancedModes
                  ? t("oioiShell.hideAdvancedModes")
                  : t("oioiShell.showAdvancedModes")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onOpenConfigDir}>
                {t("oioiShell.configDirectory")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onOpenUpdate}>
                {t("oioiShell.checkUpdates")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {!macOS && windowControls && (
            <div className="ms-1 flex shrink-0 items-center gap-1">
              {windowControls}
            </div>
          )}
        </div>
      </div>

      {/* Row 2: 顶部横向胶囊板块切换器 */}
      <div className="no-scrollbar flex overflow-x-auto px-5 pb-3 pt-0.5 sm:px-7">
        <nav
          aria-label={t("oioiShell.navLabel")}
          style={NO_DRAG}
          {...NO_DRAG_ATTR}
          className="apple-pill-track mx-auto inline-flex shrink-0 items-center gap-1 rounded-full p-1"
        >
          {navItems.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={item.onClick}
              aria-current={item.selected ? "page" : undefined}
              className={cn(
                "relative inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-medium transition-all sm:text-[13px]",
                item.selected
                  ? "bg-[#1d1d1f] text-white shadow-sm dark:bg-white dark:text-[#1d1d1f]"
                  : "text-[#555] hover:text-[#111111] dark:text-[#a3a3a3] dark:hover:text-white",
              )}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.badge && (
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.5 font-mono text-[10px]",
                    item.selected
                      ? "bg-white/20 text-white dark:bg-black/15 dark:text-[#0d0d0d]"
                      : "bg-black/[0.06] opacity-80 dark:bg-white/10",
                  )}
                >
                  {item.badge}
                </span>
              )}
              {item.dot &&
                (item.dotTone === "red" ? (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute right-1 top-0.5 flex h-2 w-2 items-center justify-center"
                  >
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400/75" />
                    <span
                      className={cn(
                        "relative inline-flex h-2 w-2 rounded-full bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.65)]",
                        item.selected
                          ? "ring-2 ring-[#1d1d1f] dark:ring-white"
                          : "ring-2 ring-white/95 dark:ring-[#1c1c1e]",
                      )}
                    />
                  </span>
                ) : (
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full bg-emerald-500"
                  />
                ))}
            </button>
          ))}
        </nav>
      </div>
    </header>
  );
}
