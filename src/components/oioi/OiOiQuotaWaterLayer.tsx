import { useEffect, useId, useState } from "react";

export interface OiOiQuotaWaterLayerProps {
  availablePct: number;
  theme: "emerald" | "blue";
  compact?: boolean;
  barId: "weekly" | "total";
  refilling?: boolean;
  animationCycle?: number;
}

export const QUOTA_WATER_FULL_THRESHOLD_PCT = 99.5;
export const QUOTA_WATER_BOTTOM_TEXT_IN_LIQUID_PCT = 38;
export const QUOTA_WATER_TOP_TEXT_IN_LIQUID_PCT = 78;
export const QUOTA_WATER_RISE_DURATION_MS = 1800;

export function computeQuotaWaterMetrics(availablePct: number): {
  clampedPct: number;
  isEmpty: boolean;
  isFull: boolean;
  visualHeightPct: number;
} {
  const safePct = Number.isFinite(availablePct) ? availablePct : 0;
  const clampedPct = Math.min(100, Math.max(0, safePct));
  if (clampedPct <= 0) {
    return {
      clampedPct: 0,
      isEmpty: true,
      isFull: false,
      visualHeightPct: 0,
    };
  }
  if (clampedPct >= QUOTA_WATER_FULL_THRESHOLD_PCT) {
    return {
      clampedPct,
      isEmpty: false,
      isFull: true,
      visualHeightPct: 100,
    };
  }
  const visualHeightPct = Math.min(92, Math.max(6, clampedPct * 0.92));
  return {
    clampedPct,
    isEmpty: false,
    isFull: false,
    visualHeightPct,
  };
}

const LIQUID_PALETTE = {
  emerald: {
    liquidGradient:
      "linear-gradient(125deg, #059669 0%, #10b981 36%, #14b8a6 70%, #06b6d4 100%)",
    waveStops: ["#10b981", "#14b8a6", "#2dd4bf"],
    waveBackFill: "rgba(20, 184, 166, 0.36)",
    starGlow: "rgba(167, 243, 208, 0.92)",
  },
  blue: {
    liquidGradient:
      "linear-gradient(125deg, #2563eb 0%, #3b82f6 38%, #6366f1 74%, #7c3aed 100%)",
    waveStops: ["#3b82f6", "#6366f1", "#818cf8"],
    waveBackFill: "rgba(99, 102, 241, 0.34)",
    starGlow: "rgba(199, 210, 254, 0.92)",
  },
  red: {
    liquidGradient:
      "linear-gradient(125deg, #dc2626 0%, #ef4444 45%, #f97316 100%)",
    waveStops: ["#ef4444", "#f43f5e", "#fb923c"],
    waveBackFill: "rgba(239, 68, 68, 0.34)",
    starGlow: "rgba(254, 202, 202, 0.9)",
  },
} as const;

const COMPACT_STAR_SEEDS = [
  { l: 14, b: 18, s: 2.5, d: 2.8, dl: 0.1 },
  { l: 28, b: 48, s: 3.5, d: 3.4, dl: 0.9 },
  { l: 44, b: 26, s: 2.2, d: 2.5, dl: 0.4 },
  { l: 58, b: 60, s: 3.0, d: 3.9, dl: 1.4 },
  { l: 74, b: 32, s: 2.6, d: 3.1, dl: 0.6 },
  { l: 86, b: 54, s: 3.2, d: 3.6, dl: 1.8 },
] as const;

const WIDE_STAR_SEEDS = [
  { l: 10, b: 22, s: 2.6, d: 2.9, dl: 0.2 },
  { l: 21, b: 56, s: 3.8, d: 3.6, dl: 0.8 },
  { l: 33, b: 30, s: 2.2, d: 2.5, dl: 1.3 },
  { l: 46, b: 64, s: 3.2, d: 3.8, dl: 0.5 },
  { l: 57, b: 24, s: 2.8, d: 3.0, dl: 1.7 },
  { l: 69, b: 52, s: 3.6, d: 3.5, dl: 0.3 },
  { l: 81, b: 36, s: 2.4, d: 2.7, dl: 1.1 },
  { l: 90, b: 60, s: 3.2, d: 3.4, dl: 1.9 },
] as const;

const COMPACT_CROSS_SEEDS = [
  { l: 36, b: 56, s: 9, d: 3.6, dl: 0.6 },
  { l: 78, b: 44, s: 8, d: 4.1, dl: 1.5 },
] as const;

const WIDE_CROSS_SEEDS = [
  { l: 27, b: 44, s: 10, d: 3.5, dl: 0.4 },
  { l: 63, b: 62, s: 9, d: 4.0, dl: 1.2 },
  { l: 85, b: 28, s: 8, d: 3.3, dl: 1.8 },
] as const;

const REFILL_BUBBLE_LEFTS = [16, 28, 42, 55, 68, 80] as const;

export function OiOiQuotaWaterLayer({
  availablePct,
  theme,
  compact = false,
  barId,
  refilling = false,
  animationCycle = 0,
}: OiOiQuotaWaterLayerProps) {
  const gradUid = useId().replace(/:/g, "");
  const { clampedPct, isEmpty, isFull, visualHeightPct } =
    computeQuotaWaterMetrics(availablePct);
  const [rising, setRising] = useState(false);

  useEffect(() => {
    if (animationCycle <= 0 || isEmpty) {
      setRising(false);
      return;
    }
    setRising(true);
    const timer = window.setTimeout(() => {
      setRising(false);
    }, QUOTA_WATER_RISE_DURATION_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [animationCycle, isEmpty]);

  const effectiveTheme: "emerald" | "blue" | "red" =
    clampedPct < 20 ? "red" : theme;
  const palette = LIQUID_PALETTE[effectiveTheme];
  const waveHeightClass = compact ? "h-3.5" : "h-5";
  const fillState = isFull ? "full" : isEmpty ? "empty" : "partial";
  const isAnimating = (rising || refilling) && !isEmpty;
  const tankHeight = isEmpty
    ? "0px"
    : isFull
      ? "calc(100% + 30px)"
      : `calc(${visualHeightPct.toFixed(1)}% + 28px)`;
  const starSeeds = compact ? COMPACT_STAR_SEEDS : WIDE_STAR_SEEDS;
  const crossSeeds = compact ? COMPACT_CROSS_SEEDS : WIDE_CROSS_SEEDS;

  return (
    <div
      aria-hidden="true"
      data-quota-bar={barId}
      data-quota-theme={effectiveTheme}
      data-quota-fill={fillState}
      data-quota-height={visualHeightPct.toFixed(1)}
      data-quota-animating={isAnimating ? "true" : "false"}
      className="pointer-events-none absolute inset-0 z-0 select-none overflow-hidden"
    >
      <div
        key={animationCycle}
        className={`absolute -bottom-7 -left-[14%] -right-[14%] transition-all duration-700 ease-out${
          isFull || isEmpty || rising ? "" : " water-tank-slosh"
        }${rising && !isEmpty ? " water-tank-rising" : ""}${
          refilling && !isEmpty ? " water-tank-refilling" : ""
        }`}
        style={{ height: tankHeight }}
      >
        {!isEmpty && (!isFull || rising || refilling) ? (
          <div
            className={`absolute inset-x-0 bottom-[calc(100%-2px)] overflow-hidden ${waveHeightClass}`}
          >
            <svg
              className="water-wave-back absolute inset-0 h-full w-[200%]"
              viewBox="0 0 600 28"
              preserveAspectRatio="none"
            >
              <path
                d="M0,14 C50,26 100,26 150,14 S250,2 300,14 C350,26 400,26 450,14 S550,2 600,14 L600,28 L0,28 Z"
                fill={palette.waveBackFill}
              />
            </svg>
            <svg
              className="water-wave-front absolute inset-0 h-full w-[200%]"
              viewBox="0 0 600 28"
              preserveAspectRatio="none"
            >
              <defs>
                <linearGradient
                  id={`waveGrad-${barId}-${gradUid}`}
                  x1="0%"
                  y1="0%"
                  x2="100%"
                  y2="0%"
                >
                  <stop offset="0%" stopColor={palette.waveStops[0]} />
                  <stop offset="50%" stopColor={palette.waveStops[1]} />
                  <stop offset="100%" stopColor={palette.waveStops[2]} />
                </linearGradient>
              </defs>
              <path
                d="M0,14 C50,2 100,2 150,14 S250,26 300,14 C350,2 400,2 450,14 S550,26 600,14 L600,28 L0,28 Z"
                fill={`url(#waveGrad-${barId}-${gradUid})`}
              />
            </svg>
          </div>
        ) : null}

        <div
          className="liquid-gradient-flow relative h-full w-full overflow-hidden"
          style={{ backgroundImage: palette.liquidGradient }}
        >
          <div className="liquid-aurora-sheen pointer-events-none absolute inset-y-0 -inset-x-1/4 bg-gradient-to-r from-transparent via-white/30 to-transparent" />
          {!isEmpty ? (
            <div className="pointer-events-none absolute inset-0 overflow-hidden">
              {starSeeds.map((st, idx) => (
                <span
                  key={idx}
                  className="liquid-star-dot"
                  style={{
                    left: `${st.l}%`,
                    bottom: `${st.b}%`,
                    width: `${st.s}px`,
                    height: `${st.s}px`,
                    boxShadow: `0 0 ${st.s * 2.6}px ${palette.starGlow}`,
                    animationDuration: `${st.d}s`,
                    animationDelay: `${st.dl}s`,
                  }}
                />
              ))}
              {crossSeeds.map((cr, idx) => (
                <svg
                  key={idx}
                  className="liquid-star-cross"
                  style={{
                    left: `${cr.l}%`,
                    bottom: `${cr.b}%`,
                    width: `${cr.s}px`,
                    height: `${cr.s}px`,
                    filter: `drop-shadow(0 0 4px ${palette.starGlow})`,
                    animationDuration: `${cr.d}s`,
                    animationDelay: `${cr.dl}s`,
                  }}
                  viewBox="0 0 16 16"
                  fill="currentColor"
                >
                  <path d="M8 0L9.5 6.5L16 8L9.5 9.5L8 16L6.5 9.5L0 8L6.5 6.5L8 0Z" />
                </svg>
              ))}
            </div>
          ) : null}

          {(rising || refilling) && !isEmpty ? (
            <div className="pointer-events-none absolute inset-0 overflow-hidden">
              {REFILL_BUBBLE_LEFTS.map((left, idx) => (
                <span
                  key={left}
                  className="water-refill-bubble"
                  style={{
                    left: `${left}%`,
                    width: `${4 + (idx % 3) * 2}px`,
                    height: `${4 + (idx % 3) * 2}px`,
                    ["--bx" as string]: `${(idx % 2 === 0 ? 1 : -1) * (4 + idx * 1.5)}px`,
                    animationDelay: `${(0.15 + idx * 0.18).toFixed(2)}s`,
                  }}
                />
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
