import { useTranslation } from "react-i18next";
import { Layers, Plug, Route, Settings2, Shuffle } from "lucide-react";
import type { AppMode } from "@/types/proxy";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { HelpTip } from "@/components/ui/help-tip";
import { HoverTip } from "@/components/ui/hover-tip";
import {
  SegmentThumb,
  useSlidingIndicator,
} from "@/components/ui/sliding-indicator";
import { cn } from "@/lib/utils";

const MODE_ICON = { direct: Plug, route: Route, stack: Layers } as const;

/** 模式色用于页头状态、tab、侧栏标签、当前卡片和激活条的 CTA。 */
export const MODE_TONE: Record<
  AppMode,
  { soft: string; text: string; dot: string; border: string }
> = {
  direct: {
    soft: "bg-direct-soft",
    text: "text-direct-text",
    dot: "bg-direct",
    border: "border-direct",
  },
  route: {
    soft: "bg-route-soft",
    text: "text-route-text",
    dot: "bg-route",
    border: "border-route",
  },
  stack: {
    soft: "bg-stack-soft",
    text: "text-stack-text",
    dot: "bg-stack",
    border: "border-stack",
  },
};

interface ModeTabsProps {
  modes: AppMode[];
  active: AppMode;
  view: AppMode;
  onView: (mode: AppMode) => void;
  failover?: {
    enabled: boolean;
    disabled?: boolean;
    onChange: (enabled: boolean) => void;
  };
  onOpenRouteSettings?: () => void;
  /** Codex 聚合页签上的「聚合设置」（子代理模型、经典子代理） */
  onOpenStackSettings?: () => void;
  /** 供应商搜索框挂在状态行右侧（由列表通过 portal 渲染进来） */
  searchSlotRef?: (node: HTMLDivElement | null) => void;
  /** 嵌入卡片头部时使用紧凑胶囊样式，不占整行顶部导航条 */
  inline?: boolean;
}

/**
 * 模式行：三段 tab 只负责查看。白底凸起只给正在看的那段；生效的那段只用模式色文字和圆点，
 * 不铺底（否则彩色那格比正在看的更抢眼）。组右边的「?」说明三种模式的区别。
 * 模式 tab 保留文字、不挂提示；右侧的故障转移、路由设置是纯图标 + HoverTip。
 */
export function ModeTabs({
  modes,
  active,
  view,
  onView,
  failover,
  onOpenRouteSettings,
  onOpenStackSettings,
  searchSlotRef,
  inline = false,
}: ModeTabsProps) {
  const { t } = useTranslation();
  const indicator = useSlidingIndicator<HTMLDivElement>(
    '[aria-pressed="true"]',
    view,
  );
  const hasTrailingControls = Boolean(
    failover || onOpenRouteSettings || onOpenStackSettings,
  );

  return (
    <div
      className={
        inline
          ? "inline-flex max-w-full flex-wrap items-center justify-center gap-1.5"
          : "flex min-h-12 shrink-0 items-center gap-4 px-6 pt-3"
      }
    >
      <div
        ref={indicator.ref}
        role="group"
        aria-label={t("mode.tabsLabel")}
        className={
          inline
            ? "relative inline-flex h-9 shrink-0 items-center gap-0.5 rounded-full border border-zinc-200/80 bg-zinc-100/90 p-[3px] dark:border-white/[0.1] dark:bg-white/[0.06]"
            : "relative inline-flex h-9 shrink-0 items-center gap-0.5 rounded-[10px] bg-subtle p-[3px]"
        }
      >
        <SegmentThumb
          rect={indicator.rect}
          animate={indicator.animate}
          className={inline ? "rounded-full" : "rounded-[7px]"}
        />
        {modes.map((mode) => {
          const Icon = MODE_ICON[mode];
          const isActive = mode === active;
          const selected = mode === view;
          return (
            <button
              key={mode}
              type="button"
              aria-pressed={selected}
              onClick={() => onView(mode)}
              className={cn(
                "relative inline-flex h-[30px] items-center justify-center gap-1.5 whitespace-nowrap transition-colors duration-150",
                inline
                  ? "rounded-full px-3 text-[12.5px]"
                  : "min-w-[96px] rounded-[7px] px-4 text-body",
                isActive
                  ? MODE_TONE[mode].text
                  : selected
                    ? "text-fg-1"
                    : "text-fg-2 hover:text-fg-1",
                selected || isActive ? "font-semibold" : "font-medium",
              )}
            >
              <Icon
                className="h-3.5 w-3.5 shrink-0"
                strokeWidth={2}
                aria-hidden="true"
              />
              {t(`mode.names.${mode}`)}
              {isActive && (
                <span
                  aria-label={t("mode.active")}
                  role="img"
                  className={cn(
                    "h-1.5 w-1.5 shrink-0 rounded-full",
                    MODE_TONE[mode].dot,
                  )}
                />
              )}
            </button>
          );
        })}
      </div>
      <HelpTip
        title={t("mode.help.title")}
        className={inline ? "ms-0.5" : "-ms-2"}
      >
        {modes.map((mode) => (
          <span key={mode} className="block">
            {t(`mode.help.${mode}`)}
          </span>
        ))}
      </HelpTip>

      {!inline && <div className="flex-1" />}
      {!inline && searchSlotRef && (
        <div
          ref={searchSlotRef}
          className="flex min-w-0 shrink items-center empty:hidden"
        />
      )}

      {inline && hasTrailingControls && (
        <div className="mx-0.5 hidden h-4 w-px bg-zinc-200 dark:bg-white/[0.12] sm:block" />
      )}

      {failover && (
        <HoverTip content={t("mode.failover")}>
          <label className="flex shrink-0 cursor-pointer items-center gap-1.5">
            <Shuffle
              className="h-4 w-4 text-fg-2"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <Switch
              size={inline ? "sm" : "default"}
              checked={failover.enabled}
              disabled={failover.disabled}
              onCheckedChange={failover.onChange}
              aria-label={t("mode.failover")}
            />
          </label>
        </HoverTip>
      )}
      {onOpenRouteSettings && (
        <HoverTip content={t("mode.routeSettings")}>
          <Button
            variant="quiet"
            size="compact"
            className={cn("shrink-0 px-0", inline ? "h-7 w-7" : "h-8 w-8")}
            aria-label={t("mode.routeSettings")}
            onClick={onOpenRouteSettings}
          >
            <Settings2 className="h-4 w-4" strokeWidth={1.75} />
          </Button>
        </HoverTip>
      )}
      {onOpenStackSettings && (
        <HoverTip content={t("mode.stackSettings.title")}>
          <Button
            variant="quiet"
            size="compact"
            className={cn("shrink-0 px-0", inline ? "h-7 w-7" : "h-8 w-8")}
            aria-label={t("mode.stackSettings.title")}
            onClick={onOpenStackSettings}
          >
            <Settings2 className="h-4 w-4" strokeWidth={1.75} />
          </Button>
        </HoverTip>
      )}
    </div>
  );
}
