import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Cpu,
  Crown,
  Layers,
  Play,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { APP_DISPLAY_NAME, IS_AGENT_EDITION } from "@/config/edition";
import { cn } from "@/lib/utils";
import type { AppMode } from "@/types/proxy";

export interface OiOiQuickGuideDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenModelConfig: () => void;
  onOpenEnvCheck?: () => void;
  codexAppMode?: AppMode;
}

export type QuickGuideTourTargetId =
  | "oioi-mode-tabs"
  | "oioi-quota-card"
  | "oioi-model-selector"
  | "oioi-feature-switches"
  | "oioi-launch-actions"
  | "oioi-compute-mode";

export type TourPlacement = "bottom" | "top" | "right" | "left" | "center";

export interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface PopoverLayout {
  top: number;
  left: number;
  placement: TourPlacement;
  arrowOffset: number | null;
}

interface TourStepConfig {
  id: string;
  target: QuickGuideTourTargetId;
  requiresChildren?: boolean;
  titleKey: string;
  descKey: string;
  pointKeys: [string, string];
  iconBgClass: string;
  renderIcon: () => ReactNode;
  action?: "model" | "env";
}

const SPOTLIGHT_PADDING = 8;
const VIEWPORT_MARGIN = 16;
const POPOVER_GAP = 14;
const DEFAULT_CARD_WIDTH = 348;
const DEFAULT_CARD_HEIGHT = 264;
const ARROW_EDGE_INSET = 24;

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

export function computePopoverPosition(
  rect: SpotlightRect | null,
  cardSize: { width: number; height: number },
  viewport: { width: number; height: number },
): PopoverLayout {
  const maxW = Math.max(240, viewport.width - VIEWPORT_MARGIN * 2);
  const maxH = Math.max(180, viewport.height - VIEWPORT_MARGIN * 2);
  const cardW = Math.min(cardSize.width || DEFAULT_CARD_WIDTH, maxW);
  const cardH = Math.min(cardSize.height || DEFAULT_CARD_HEIGHT, maxH);

  const centerLayout = (): PopoverLayout => ({
    top: clamp(
      Math.round((viewport.height - cardH) / 2),
      VIEWPORT_MARGIN,
      viewport.height - VIEWPORT_MARGIN - cardH,
    ),
    left: clamp(
      Math.round((viewport.width - cardW) / 2),
      VIEWPORT_MARGIN,
      viewport.width - VIEWPORT_MARGIN - cardW,
    ),
    placement: "center",
    arrowOffset: null,
  });

  if (!rect || rect.width <= 0 || rect.height <= 0) {
    return centerLayout();
  }

  const targetCenterX = rect.left + rect.width / 2;
  const targetCenterY = rect.top + rect.height / 2;
  const maxLeft = viewport.width - VIEWPORT_MARGIN - cardW;
  const maxTop = viewport.height - VIEWPORT_MARGIN - cardH;

  // Prefer placing below, above, right, then left so the spotlight area stays unobstructed
  const spaceBottom =
    viewport.height - VIEWPORT_MARGIN - (rect.top + rect.height);
  if (spaceBottom >= cardH + POPOVER_GAP) {
    const left = clamp(
      Math.round(targetCenterX - cardW / 2),
      VIEWPORT_MARGIN,
      maxLeft,
    );
    return {
      top: Math.round(rect.top + rect.height + POPOVER_GAP),
      left,
      placement: "bottom",
      arrowOffset: clamp(
        Math.round(targetCenterX - left),
        ARROW_EDGE_INSET,
        Math.max(ARROW_EDGE_INSET, cardW - ARROW_EDGE_INSET),
      ),
    };
  }

  const spaceTop = rect.top - VIEWPORT_MARGIN;
  if (spaceTop >= cardH + POPOVER_GAP) {
    const left = clamp(
      Math.round(targetCenterX - cardW / 2),
      VIEWPORT_MARGIN,
      maxLeft,
    );
    return {
      top: Math.round(rect.top - POPOVER_GAP - cardH),
      left,
      placement: "top",
      arrowOffset: clamp(
        Math.round(targetCenterX - left),
        ARROW_EDGE_INSET,
        Math.max(ARROW_EDGE_INSET, cardW - ARROW_EDGE_INSET),
      ),
    };
  }

  const spaceRight =
    viewport.width - VIEWPORT_MARGIN - (rect.left + rect.width);
  if (spaceRight >= cardW + POPOVER_GAP) {
    const top = clamp(
      Math.round(targetCenterY - cardH / 2),
      VIEWPORT_MARGIN,
      maxTop,
    );
    return {
      top,
      left: Math.round(rect.left + rect.width + POPOVER_GAP),
      placement: "right",
      arrowOffset: clamp(
        Math.round(targetCenterY - top),
        ARROW_EDGE_INSET,
        Math.max(ARROW_EDGE_INSET, cardH - ARROW_EDGE_INSET),
      ),
    };
  }

  const spaceLeft = rect.left - VIEWPORT_MARGIN;
  if (spaceLeft >= cardW + POPOVER_GAP) {
    const top = clamp(
      Math.round(targetCenterY - cardH / 2),
      VIEWPORT_MARGIN,
      maxTop,
    );
    return {
      top,
      left: Math.round(rect.left - POPOVER_GAP - cardW),
      placement: "left",
      arrowOffset: clamp(
        Math.round(targetCenterY - top),
        ARROW_EDGE_INSET,
        Math.max(ARROW_EDGE_INSET, cardH - ARROW_EDGE_INSET),
      ),
    };
  }

  return centerLayout();
}

function isElementVisibleForTour(
  element: HTMLElement | null,
  requiresChildren?: boolean,
): element is HTMLElement {
  if (!element || typeof window === "undefined") return false;
  if (requiresChildren && element.childElementCount === 0) return false;
  const style = window.getComputedStyle(element);
  if (style.display === "none" || style.visibility === "hidden") {
    return false;
  }
  return true;
}

export function OiOiQuickGuideDialog({
  open,
  onOpenChange,
  onOpenModelConfig,
  onOpenEnvCheck,
  codexAppMode = "direct",
}: OiOiQuickGuideDialogProps) {
  const { t } = useTranslation();
  const rawMaskId = useId();
  const maskId = `oioi-tour-mask-${rawMaskId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const cardRef = useRef<HTMLDivElement | null>(null);

  const [stepIndex, setStepIndex] = useState(0);
  const [spotlightRect, setSpotlightRect] = useState<SpotlightRect | null>(
    null,
  );
  const [cardSize, setCardSize] = useState<{ width: number; height: number }>({
    width: DEFAULT_CARD_WIDTH,
    height: DEFAULT_CARD_HEIGHT,
  });
  const [viewport, setViewport] = useState<{ width: number; height: number }>(
    () =>
      typeof window !== "undefined"
        ? { width: window.innerWidth, height: window.innerHeight }
        : { width: 1120, height: 720 },
  );

  const allSteps = useMemo<TourStepConfig[]>(
    () => [
      {
        id: "mode-tabs",
        target: "oioi-mode-tabs",
        requiresChildren: true,
        titleKey: "oioiAccount.quickGuideTourModeTitle",
        descKey: "oioiAccount.quickGuideTourModeDesc",
        pointKeys: [
          "oioiAccount.quickGuideTourModePoint1",
          "oioiAccount.quickGuideTourModePoint2",
        ],
        iconBgClass:
          "bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400",
        renderIcon: () => <Layers className="h-4 w-4" strokeWidth={2} />,
      },
      {
        id: "quota-card",
        target: "oioi-quota-card",
        titleKey: "oioiAccount.quickGuideTourQuotaTitle",
        descKey: IS_AGENT_EDITION
          ? "oioiAccount.quickGuideTourQuotaDescAgent"
          : "oioiAccount.quickGuideTourQuotaDesc",
        pointKeys: [
          "oioiAccount.quickGuideTourQuotaPoint1",
          "oioiAccount.quickGuideTourQuotaPoint2",
        ],
        iconBgClass:
          "bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300",
        renderIcon: () => <Crown className="h-4 w-4" strokeWidth={2} />,
      },
      {
        id: "model-selector",
        target: "oioi-model-selector",
        titleKey: "oioiAccount.quickGuideTourModelTitle",
        descKey:
          codexAppMode === "direct"
            ? "oioiAccount.quickGuideTourModelDesc"
            : "oioiAccount.quickGuideTourModelDescRoute",
        pointKeys: [
          "oioiAccount.quickGuideTourModelPoint1",
          "oioiAccount.quickGuideTourModelPoint2",
        ],
        iconBgClass:
          "bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300",
        renderIcon: () => <Cpu className="h-4 w-4" strokeWidth={2} />,
        action: "model",
      },
      {
        id: "feature-switches",
        target: "oioi-feature-switches",
        titleKey: "oioiAccount.quickGuideTourSwitchesTitle",
        descKey: "oioiAccount.quickGuideTourSwitchesDesc",
        pointKeys: [
          "oioiAccount.quickGuideTourSwitchesPoint1",
          "oioiAccount.quickGuideTourSwitchesPoint2",
        ],
        iconBgClass:
          "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300",
        renderIcon: () => <Sparkles className="h-4 w-4" strokeWidth={2} />,
      },
      {
        id: "launch-actions",
        target: "oioi-launch-actions",
        titleKey: IS_AGENT_EDITION
          ? "oioiAccount.quickGuideTourLaunchTitleAgent"
          : "oioiAccount.quickGuideTourLaunchTitle",
        descKey: IS_AGENT_EDITION
          ? "oioiAccount.quickGuideTourLaunchDescAgent"
          : "oioiAccount.quickGuideTourLaunchDesc",
        pointKeys: [
          "oioiAccount.quickGuideTourLaunchPoint1",
          "oioiAccount.quickGuideTourLaunchPoint2",
        ],
        iconBgClass:
          "bg-zinc-900 text-amber-300 dark:bg-white/15 dark:text-amber-300",
        renderIcon: () => <Play className="h-4 w-4 fill-current" />,
        action: onOpenEnvCheck ? "env" : undefined,
      },
      {
        id: "compute-mode",
        target: "oioi-compute-mode",
        titleKey: "oioiAccount.quickGuideTourComputeTitle",
        descKey: "oioiAccount.quickGuideTourComputeDesc",
        pointKeys: [
          "oioiAccount.quickGuideTourComputePoint1",
          "oioiAccount.quickGuideTourComputePoint2",
        ],
        iconBgClass:
          "bg-sky-50 text-sky-600 dark:bg-sky-500/15 dark:text-sky-300",
        renderIcon: () => (
          <SlidersHorizontal className="h-4 w-4" strokeWidth={2} />
        ),
      },
    ],
    [codexAppMode, onOpenEnvCheck],
  );

  const computeMatchedSteps = useCallback((): TourStepConfig[] => {
    if (typeof document === "undefined") {
      return allSteps.slice(1, 5);
    }
    const matched = allSteps.filter((step) => {
      const el = document.querySelector<HTMLElement>(
        `[data-tour="${step.target}"]`,
      );
      return isElementVisibleForTour(el, step.requiresChildren);
    });
    return matched.length > 0 ? matched : allSteps.slice(1, 5);
  }, [allSteps]);

  const [availableSteps, setAvailableSteps] = useState<TourStepConfig[]>(() =>
    computeMatchedSteps(),
  );

  useLayoutEffect(() => {
    if (!open) return;
    setStepIndex(0);
    setAvailableSteps(computeMatchedSteps());
  }, [open, computeMatchedSteps]);

  const safeIndex = Math.min(stepIndex, Math.max(0, availableSteps.length - 1));
  const activeStep = availableSteps[safeIndex] ?? allSteps[1];
  const isFirstStep = safeIndex === 0;
  const isLastStep = safeIndex >= availableSteps.length - 1;

  const measureCurrentTarget = useCallback(() => {
    if (
      !open ||
      typeof window === "undefined" ||
      typeof document === "undefined"
    )
      return;
    setViewport({ width: window.innerWidth, height: window.innerHeight });

    const target = document.querySelector<HTMLElement>(
      `[data-tour="${activeStep.target}"]`,
    );
    if (!isElementVisibleForTour(target, activeStep.requiresChildren)) {
      setSpotlightRect(null);
      return;
    }
    const raw = target.getBoundingClientRect();
    if (raw.width <= 4 || raw.height <= 4) {
      setSpotlightRect(null);
      return;
    }
    setSpotlightRect({
      top: Math.round(raw.top - SPOTLIGHT_PADDING),
      left: Math.round(raw.left - SPOTLIGHT_PADDING),
      width: Math.round(raw.width + SPOTLIGHT_PADDING * 2),
      height: Math.round(raw.height + SPOTLIGHT_PADDING * 2),
    });
  }, [open, activeStep]);

  useLayoutEffect(() => {
    if (!open) return;
    measureCurrentTarget();
    const cardEl = cardRef.current;
    if (!cardEl) return;

    const updateSize = () => {
      const rect = cardEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setCardSize({
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        });
      }
    };
    updateSize();

    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateSize);
    observer.observe(cardEl);
    return () => observer.disconnect();
  }, [open, safeIndex, activeStep.id, measureCurrentTarget]);

  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const target = document.querySelector<HTMLElement>(
      `[data-tour="${activeStep.target}"]`,
    );
    if (isElementVisibleForTour(target, activeStep.requiresChildren)) {
      const rect = target.getBoundingClientRect();
      const outOfViewport =
        rect.width > 4 &&
        rect.height > 4 &&
        (rect.top < VIEWPORT_MARGIN ||
          rect.bottom > window.innerHeight - VIEWPORT_MARGIN);
      if (outOfViewport) {
        target.scrollIntoView?.({
          behavior: "smooth",
          block: "nearest",
          inline: "nearest",
        });
      }
    }

    const rafId = window.requestAnimationFrame(measureCurrentTarget);
    const t1 = window.setTimeout(measureCurrentTarget, 140);
    const t2 = window.setTimeout(measureCurrentTarget, 340);

    window.addEventListener("resize", measureCurrentTarget);
    window.addEventListener("scroll", measureCurrentTarget, true);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener("resize", measureCurrentTarget);
      window.removeEventListener("scroll", measureCurrentTarget, true);
    };
  }, [open, activeStep, measureCurrentTarget]);

  const handleClose = useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);

  const handleNext = useCallback(() => {
    if (isLastStep) {
      handleClose();
      return;
    }
    setStepIndex((prev) => Math.min(prev + 1, availableSteps.length - 1));
  }, [isLastStep, handleClose, availableSteps.length]);

  const handlePrev = useCallback(() => {
    setStepIndex((prev) => Math.max(prev - 1, 0));
  }, []);

  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        handleClose();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        handleNext();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        handlePrev();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, handleClose, handleNext, handlePrev]);

  if (!open || typeof document === "undefined") {
    return null;
  }

  const popover = computePopoverPosition(spotlightRect, cardSize, viewport);

  return createPortal(
    <div
      data-testid="oioi-quick-guide-backdrop"
      className="fixed inset-0 z-[90]"
      onClick={handleClose}
    >
      {/* Dimmed backdrop with smooth SVG cutout over the highlighted widget */}
      <svg
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 h-full w-full"
        width={viewport.width}
        height={viewport.height}
      >
        <defs>
          <mask id={maskId}>
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            {spotlightRect ? (
              <rect
                x={spotlightRect.left}
                y={spotlightRect.top}
                width={spotlightRect.width}
                height={spotlightRect.height}
                rx={18}
                ry={18}
                fill="black"
              />
            ) : null}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          className="fill-slate-900/45 dark:fill-black/65"
          mask={`url(#${maskId})`}
        />
      </svg>

      {/* Glowing focus ring around target element */}
      {spotlightRect ? (
        <div
          aria-hidden="true"
          data-testid="oioi-tour-spotlight-ring"
          className="tour-spotlight-ring pointer-events-none fixed z-[91]"
          style={{
            top: spotlightRect.top,
            left: spotlightRect.left,
            width: spotlightRect.width,
            height: spotlightRect.height,
          }}
        />
      ) : null}

      {/* Floating Apple frosted-glass guide card */}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="oioi-quick-guide-step-title"
        data-testid="oioi-quick-guide-dialog"
        data-tour-step={activeStep.id}
        data-tour-placement={popover.placement}
        onClick={(event) => event.stopPropagation()}
        style={{
          top: popover.top,
          left: popover.left,
        }}
        className="apple-modal fixed z-[92] w-[348px] max-w-[calc(100vw-2rem)] rounded-[22px] p-4 transition-[top,left] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
      >
        {/* Directional pointer arrow toward highlighted area */}
        {popover.arrowOffset !== null && popover.placement === "bottom" ? (
          <span
            aria-hidden="true"
            style={{ left: popover.arrowOffset - 6 }}
            className="pointer-events-none absolute -top-1.5 h-3 w-3 rotate-45 border-l border-t border-white/80 bg-white/90 dark:border-white/15 dark:bg-[#1e1e24]"
          />
        ) : null}
        {popover.arrowOffset !== null && popover.placement === "top" ? (
          <span
            aria-hidden="true"
            style={{ left: popover.arrowOffset - 6 }}
            className="pointer-events-none absolute -bottom-1.5 h-3 w-3 rotate-45 border-b border-r border-black/[0.08] bg-white/90 dark:border-white/15 dark:bg-[#1e1e24]"
          />
        ) : null}
        {popover.arrowOffset !== null && popover.placement === "right" ? (
          <span
            aria-hidden="true"
            style={{ top: popover.arrowOffset - 6 }}
            className="pointer-events-none absolute -left-1.5 h-3 w-3 rotate-45 border-b border-l border-white/80 bg-white/90 dark:border-white/15 dark:bg-[#1e1e24]"
          />
        ) : null}
        {popover.arrowOffset !== null && popover.placement === "left" ? (
          <span
            aria-hidden="true"
            style={{ top: popover.arrowOffset - 6 }}
            className="pointer-events-none absolute -right-1.5 h-3 w-3 rotate-45 border-r border-t border-black/[0.08] bg-white/90 dark:border-white/15 dark:bg-[#1e1e24]"
          />
        ) : null}

        {/* Top header: step badge + brand guide title + counter + close */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={cn(
                "flex h-7 w-7 shrink-0 items-center justify-center rounded-xl",
                activeStep.iconBgClass,
              )}
            >
              {activeStep.renderIcon()}
            </span>
            <div className="flex min-w-0 items-center gap-1.5">
              <BookOpen
                className="h-3.5 w-3.5 shrink-0 text-[#86868b]"
                strokeWidth={2}
              />
              <span className="truncate text-[11px] font-semibold text-[#6e6e73] dark:text-[#a1a1a6]">
                {t("oioiAccount.quickGuideTitle", { app: APP_DISPLAY_NAME })}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <span className="rounded-full bg-black/[0.05] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#515154] tabular-nums dark:bg-white/10 dark:text-[#d2d2d7]">
              {t("oioiAccount.quickGuideStepCounter", {
                current: safeIndex + 1,
                total: availableSteps.length,
              })}
            </span>
            <button
              type="button"
              onClick={handleClose}
              aria-label={t("oioiAccount.quickGuideCloseAria")}
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-black/[0.05] text-[#6e6e73] transition-colors hover:bg-black/10 hover:text-[#111111] dark:bg-white/10 dark:text-[#a1a1a6] dark:hover:bg-white/15 dark:hover:text-white"
            >
              <X className="h-3.5 w-3.5" strokeWidth={2.2} />
            </button>
          </div>
        </div>

        {/* Step body: concise title, overview, key bullets & contextual quick action */}
        <div className="mt-3 space-y-2.5">
          <h3
            id="oioi-quick-guide-step-title"
            className="m-0 text-[15px] font-bold tracking-[-0.015em] text-[#111111] dark:text-white"
          >
            {t(activeStep.titleKey)}
          </h3>
          <p className="m-0 text-xs leading-relaxed text-[#515154] dark:text-[#b4b4bb]">
            {t(activeStep.descKey)}
          </p>

          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {activeStep.pointKeys.map((key) => (
              <span
                key={key}
                className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.06] bg-black/[0.03] px-2.5 py-1 text-[11px] font-medium text-[#3a3a3c] dark:border-white/[0.08] dark:bg-white/[0.06] dark:text-[#d2d2d7]"
              >
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-blue-500" />
                <span>{t(key)}</span>
              </span>
            ))}
          </div>

          {activeStep.action === "model" ? (
            <div className="pt-0.5">
              <button
                type="button"
                onClick={() => {
                  handleClose();
                  onOpenModelConfig();
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1.5 text-[11px] font-semibold text-blue-600 transition-colors hover:bg-blue-100 dark:bg-blue-500/15 dark:text-blue-300 dark:hover:bg-blue-500/25"
              >
                <Cpu className="h-3.5 w-3.5" strokeWidth={2} />
                <span>{t("oioiAccount.quickGuideAddModel")}</span>
              </button>
            </div>
          ) : null}

          {activeStep.action === "env" && onOpenEnvCheck ? (
            <div className="pt-0.5">
              <button
                type="button"
                onClick={() => {
                  handleClose();
                  onOpenEnvCheck();
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1.5 text-[11px] font-semibold text-emerald-700 transition-colors hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25"
              >
                <Activity className="h-3.5 w-3.5" strokeWidth={2} />
                <span>{t("oioiAccount.quickGuideEnvCheck")}</span>
              </button>
            </div>
          ) : null}
        </div>

        {/* Footer: clickable progress dots + prev/skip + next/finish */}
        <div className="mt-4 flex items-center justify-between gap-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
          <div className="flex items-center gap-1.5">
            {availableSteps.map((step, idx) => {
              const active = idx === safeIndex;
              return (
                <button
                  key={step.id}
                  type="button"
                  aria-label={t("oioiAccount.quickGuideStepDotAria", {
                    step: idx + 1,
                  })}
                  aria-current={active ? "step" : undefined}
                  onClick={() => setStepIndex(idx)}
                  className={cn(
                    "h-1.5 cursor-pointer rounded-full transition-all duration-200",
                    active
                      ? "w-4 bg-[#1d1d1f] dark:bg-white"
                      : "w-1.5 bg-black/20 hover:bg-black/35 dark:bg-white/25 dark:hover:bg-white/45",
                  )}
                />
              );
            })}
          </div>

          <div className="flex items-center gap-1.5">
            {isFirstStep ? (
              <button
                type="button"
                onClick={handleClose}
                className="cursor-pointer rounded-full px-2.5 py-1.5 text-xs font-medium text-[#6e6e73] transition-colors hover:bg-black/[0.04] hover:text-[#111111] dark:text-[#a1a1a6] dark:hover:bg-white/[0.08] dark:hover:text-white"
              >
                {t("oioiAccount.quickGuideSkip")}
              </button>
            ) : (
              <button
                type="button"
                onClick={handlePrev}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-medium text-[#515154] transition-colors hover:bg-black/[0.05] hover:text-[#111111] dark:text-[#d2d2d7] dark:hover:bg-white/10 dark:hover:text-white"
              >
                <ArrowLeft className="h-3 w-3" strokeWidth={2.2} />
                <span>{t("oioiAccount.quickGuidePrev")}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleNext}
              className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[#111111] px-3.5 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 dark:bg-white dark:text-[#111111]"
            >
              <span>
                {isLastStep
                  ? t("oioiAccount.quickGuideFinish")
                  : t("oioiAccount.quickGuideNext")}
              </span>
              {!isLastStep ? (
                <ArrowRight className="h-3 w-3" strokeWidth={2.2} />
              ) : null}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
