import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type WheelEvent,
} from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

export interface OiOiPlanTabEntry {
  id: number;
  label: string;
}

interface OiOiPlanTabsRailProps {
  items: OiOiPlanTabEntry[];
  activeId: number | null;
  ariaLabel: string;
  scrollPrevLabel: string;
  scrollNextLabel: string;
  compactInline?: boolean;
  onSelect: (id: number) => void;
}

const SCROLL_EDGE_EPSILON = 2;
const COMPACT_HYSTERESIS_PX = 12;
const INLINE_COMPACT_WIDTH_THRESHOLD = 250;
const RAIL_COMPACT_WIDTH_THRESHOLD = 440;
const RAIL_COMPACT_COUNT_THRESHOLD = 5;

function estimateFullTabsWidth(items: OiOiPlanTabEntry[]): number {
  let total = 10; // outer pill track horizontal padding
  for (let i = 0; i < items.length; i += 1) {
    const label = items[i].label;
    let textPx = 0;
    for (const ch of label) {
      textPx += ch.charCodeAt(0) > 127 ? 12 : 7;
    }
    const contentPx = Math.min(140, textPx);
    total += contentPx + 20; // tab horizontal padding (px-2.5)
    if (i > 0) {
      total += 2; // gap-0.5
    }
  }
  return total;
}

export function OiOiPlanTabsRail({
  items,
  activeId,
  ariaLabel,
  scrollPrevLabel,
  scrollNextLabel,
  compactInline = false,
  onSelect,
}: OiOiPlanTabsRailProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const tabsScrollRef = useRef<HTMLDivElement | null>(null);
  const tabButtonRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const fullRequiredWidthRef = useRef(0);
  const [overflowCompact, setOverflowCompact] = useState(false);
  const [scrollState, setScrollState] = useState({
    canScrollLeft: false,
    canScrollRight: false,
  });

  const itemsKey = useMemo(
    () => items.map((item) => `${item.id}:${item.label}`).join("|"),
    [items],
  );

  const estimatedFullWidth = useMemo(
    () => estimateFullTabsWidth(items),
    [items],
  );

  const defaultCompact = useMemo(() => {
    if (items.length <= 1) return false;
    return compactInline
      ? items.length >= RAIL_COMPACT_COUNT_THRESHOLD ||
          estimatedFullWidth > INLINE_COMPACT_WIDTH_THRESHOLD
      : items.length >= RAIL_COMPACT_COUNT_THRESHOLD ||
          estimatedFullWidth > RAIL_COMPACT_WIDTH_THRESHOLD;
  }, [compactInline, estimatedFullWidth, items.length]);

  useEffect(() => {
    fullRequiredWidthRef.current = 0;
    setOverflowCompact(false);
  }, [itemsKey]);

  const isCompact = items.length > 1 && (defaultCompact || overflowCompact);

  const updateScrollState = useCallback(() => {
    const el = tabsScrollRef.current;
    if (!el) return;
    const canScrollLeft = el.scrollLeft > SCROLL_EDGE_EPSILON;
    const canScrollRight =
      el.scrollLeft + el.clientWidth < el.scrollWidth - SCROLL_EDGE_EPSILON;
    setScrollState((prev) =>
      prev.canScrollLeft === canScrollLeft &&
      prev.canScrollRight === canScrollRight
        ? prev
        : { canScrollLeft, canScrollRight },
    );
  }, []);

  const updateLayoutState = useCallback(() => {
    const wrapperEl = wrapperRef.current;
    const tabsEl = tabsScrollRef.current;
    if (!wrapperEl || !tabsEl) return;

    if (!defaultCompact && items.length > 1 && wrapperEl.clientWidth > 0) {
      if (!overflowCompact) {
        const required = Math.max(
          fullRequiredWidthRef.current,
          tabsEl.scrollWidth,
        );
        fullRequiredWidthRef.current = required;
        if (tabsEl.scrollWidth > wrapperEl.clientWidth - SCROLL_EDGE_EPSILON) {
          setOverflowCompact(true);
        }
      } else if (
        fullRequiredWidthRef.current > 0 &&
        wrapperEl.clientWidth >=
          fullRequiredWidthRef.current + COMPACT_HYSTERESIS_PX
      ) {
        setOverflowCompact(false);
      }
    }

    updateScrollState();
  }, [defaultCompact, items.length, overflowCompact, updateScrollState]);

  useEffect(() => {
    const wrapperEl = wrapperRef.current;
    const tabsEl = tabsScrollRef.current;
    if (!wrapperEl || !tabsEl) return;

    updateLayoutState();
    const rafId =
      typeof window !== "undefined" &&
      typeof window.requestAnimationFrame === "function"
        ? window.requestAnimationFrame(updateLayoutState)
        : null;

    const handleResize = () => updateLayoutState();
    window.addEventListener("resize", handleResize);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        updateLayoutState();
      });
      observer.observe(wrapperEl);
      observer.observe(tabsEl);
    }

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      window.removeEventListener("resize", handleResize);
      observer?.disconnect();
    };
  }, [isCompact, itemsKey, updateLayoutState]);

  useEffect(() => {
    if (activeId === null) return;
    const container = tabsScrollRef.current;
    const button = tabButtonRefs.current.get(activeId);
    if (!container || !button) return;

    const pad = 8;
    const viewLeft = container.scrollLeft;
    const viewRight = viewLeft + container.clientWidth;
    const itemLeft = button.offsetLeft;
    const itemRight = itemLeft + button.offsetWidth;

    let nextLeft: number | null = null;
    if (itemLeft < viewLeft + pad) {
      nextLeft = Math.max(0, itemLeft - pad);
    } else if (itemRight > viewRight - pad) {
      nextLeft = Math.max(0, itemRight - container.clientWidth + pad);
    }

    if (nextLeft !== null && Math.abs(nextLeft - viewLeft) > 1) {
      if (typeof container.scrollTo === "function") {
        container.scrollTo({ left: nextLeft, behavior: "smooth" });
      } else {
        container.scrollLeft = nextLeft;
      }
      updateScrollState();
    }
  }, [activeId, isCompact, items, updateScrollState]);

  const scrollByDirection = (direction: -1 | 1) => {
    const el = tabsScrollRef.current;
    if (!el) return;
    const step = Math.max(120, Math.round(el.clientWidth * 0.7));
    const targetLeft = el.scrollLeft + direction * step;
    if (typeof el.scrollTo === "function") {
      el.scrollTo({ left: targetLeft, behavior: "smooth" });
    } else {
      el.scrollLeft = targetLeft;
    }
  };

  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    const el = tabsScrollRef.current;
    if (!el) return;
    if (el.scrollWidth <= el.clientWidth + SCROLL_EDGE_EPSILON) return;
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && event.deltaY !== 0) {
      event.preventDefault();
      el.scrollLeft += event.deltaY;
    }
  };

  const hasOverflow = scrollState.canScrollLeft || scrollState.canScrollRight;
  const navBtnSize = compactInline ? "h-6 w-6" : "h-7 w-7";
  const navBtnClass = cn(
    "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full border border-black/[0.06] bg-white/90 text-[#515154] shadow-xs transition-all hover:bg-white hover:text-[#1d1d1f] disabled:pointer-events-none disabled:opacity-35 dark:border-white/[0.1] dark:bg-white/[0.08] dark:text-[#d2d2d7] dark:hover:bg-white/[0.14] dark:hover:text-white",
    navBtnSize,
  );

  return (
    <div
      ref={wrapperRef}
      data-plan-switcher-layout={compactInline ? "inline" : "rail"}
      className={cn(
        "flex min-w-0 max-w-full items-center",
        compactInline ? "flex-1 gap-1" : "w-full gap-1.5",
      )}
    >
      {hasOverflow ? (
        <button
          type="button"
          aria-label={scrollPrevLabel}
          disabled={!scrollState.canScrollLeft}
          onClick={() => scrollByDirection(-1)}
          className={navBtnClass}
        >
          <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2.2} />
        </button>
      ) : null}

      <div
        ref={tabsScrollRef}
        role="tablist"
        aria-label={ariaLabel}
        data-plan-tabs-compact={isCompact ? "true" : "false"}
        onScroll={updateScrollState}
        onWheel={handleWheel}
        className="apple-pill-track no-scrollbar inline-flex min-w-0 max-w-full flex-nowrap items-center gap-0.5 self-start overflow-x-auto rounded-full p-1"
      >
        {items.map((item, index) => {
          const selected = item.id === activeId;
          const showCompactNumber = isCompact && !selected;
          const displayText = showCompactNumber ? `#${index + 1}` : item.label;
          return (
            <button
              key={item.id}
              ref={(node) => {
                if (node) {
                  tabButtonRefs.current.set(item.id, node);
                } else {
                  tabButtonRefs.current.delete(item.id);
                }
              }}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-label={showCompactNumber ? item.label : undefined}
              title={item.label}
              onClick={() => onSelect(item.id)}
              className={cn(
                "shrink-0 cursor-pointer whitespace-nowrap rounded-full py-1 text-xs transition-all duration-150",
                showCompactNumber
                  ? "min-w-[30px] px-2 text-center tabular-nums"
                  : "max-w-[140px] truncate px-2.5",
                selected
                  ? "bg-white/95 font-semibold text-[#1d1d1f] shadow-sm dark:bg-white/15 dark:text-white"
                  : "font-medium text-[#6e6e73] hover:text-[#1d1d1f] dark:text-[#a1a1a6] dark:hover:text-white",
              )}
            >
              {displayText}
            </button>
          );
        })}
      </div>

      {hasOverflow ? (
        <button
          type="button"
          aria-label={scrollNextLabel}
          disabled={!scrollState.canScrollRight}
          onClick={() => scrollByDirection(1)}
          className={navBtnClass}
        >
          <ChevronRight className="h-3.5 w-3.5" strokeWidth={2.2} />
        </button>
      ) : null}
    </div>
  );
}
