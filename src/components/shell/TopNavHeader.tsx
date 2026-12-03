import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  BookOpen,
  ChartColumn,
  Clock,
  Cpu,
  Download,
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
import { cn } from "@/lib/utils";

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
      aria-hidden="true"
    >
      <path d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729z" />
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
      onClick: () => onSelectPage("update"),
    },
  ];

  return (
    <header
      id="app-top-header"
      className="shrink-0 border-b border-black/[0.06] bg-[#fafaf9]/90 backdrop-blur-md dark:border-white/[0.08] dark:bg-[#141414]/90"
    >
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
          macOS ? "pe-5 ps-[84px] sm:pe-7" : "px-5 sm:px-7",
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
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-[#0d0d0d] text-white shadow-sm dark:bg-white dark:text-[#0d0d0d]">
              <CodexBrandMark className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold tracking-tight text-[#0d0d0d] dark:text-white sm:text-[15px]">
              OiOi-Codex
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
              <div className="flex items-center rounded-full border border-black/[0.1] bg-white px-3 py-1 transition-all dark:border-white/[0.14] dark:bg-[#1c1c1c]">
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
      <div className="no-scrollbar overflow-x-auto px-5 pb-3 pt-0.5 sm:px-7">
        <nav
          aria-label={t("oioiShell.navLabel")}
          style={NO_DRAG}
          {...NO_DRAG_ATTR}
          className="inline-flex items-center gap-1 rounded-full border border-black/[0.06] bg-[#f1f1ef] p-1 dark:border-white/[0.08] dark:bg-[#1b1b1b]"
        >
          {navItems.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={item.onClick}
              aria-current={item.selected ? "page" : undefined}
              className={cn(
                "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-medium transition-all sm:text-[13px]",
                item.selected
                  ? "bg-[#0d0d0d] text-white shadow-sm dark:bg-white dark:text-[#0d0d0d]"
                  : "text-[#5d5d5d] hover:text-[#0d0d0d] dark:text-[#a3a3a3] dark:hover:text-white",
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
              {item.dot && (
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full bg-emerald-500"
                />
              )}
            </button>
          ))}
        </nav>
      </div>
    </header>
  );
}
