export interface OiOiQuotaWaterLayerProps {
  availablePct: number;
  theme: "emerald" | "blue";
  compact?: boolean;
  barId: "weekly" | "total";
}

export const QUOTA_WATER_FULL_THRESHOLD_PCT = 99.5;
export const QUOTA_WATER_BOTTOM_TEXT_IN_LIQUID_PCT = 38;
export const QUOTA_WATER_TOP_TEXT_IN_LIQUID_PCT = 78;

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
    liquidGradient: "linear-gradient(180deg, #10b981 0%, #059669 100%)",
    waveFrontFill: "#10b981",
    waveBackFill: "rgba(16, 185, 129, 0.34)",
  },
  blue: {
    liquidGradient: "linear-gradient(180deg, #3b82f6 0%, #2563eb 100%)",
    waveFrontFill: "#3b82f6",
    waveBackFill: "rgba(59, 130, 246, 0.34)",
  },
  red: {
    liquidGradient: "linear-gradient(180deg, #ef4444 0%, #dc2626 100%)",
    waveFrontFill: "#ef4444",
    waveBackFill: "rgba(239, 68, 68, 0.34)",
  },
} as const;

export function OiOiQuotaWaterLayer({
  availablePct,
  theme,
  compact = false,
  barId,
}: OiOiQuotaWaterLayerProps) {
  const { clampedPct, isEmpty, isFull, visualHeightPct } =
    computeQuotaWaterMetrics(availablePct);
  const effectiveTheme: "emerald" | "blue" | "red" =
    clampedPct < 20 ? "red" : theme;
  const palette = LIQUID_PALETTE[effectiveTheme];
  const waveHeightClass = compact ? "h-3.5" : "h-5";
  const fillState = isFull ? "full" : isEmpty ? "empty" : "partial";
  const tankHeight = isEmpty
    ? "0px"
    : isFull
      ? "calc(100% + 30px)"
      : `calc(${visualHeightPct.toFixed(1)}% + 28px)`;

  return (
    <div
      aria-hidden="true"
      data-quota-bar={barId}
      data-quota-theme={effectiveTheme}
      data-quota-fill={fillState}
      data-quota-height={visualHeightPct.toFixed(1)}
      className="pointer-events-none absolute inset-0 z-0 select-none overflow-hidden"
    >
      <div
        className={`absolute -bottom-7 -left-[14%] -right-[14%] transition-all duration-700 ease-out${isFull || isEmpty ? "" : " water-tank-slosh"}`}
        style={{ height: tankHeight }}
      >
        {!isEmpty && !isFull ? (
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
              <path
                d="M0,14 C50,2 100,2 150,14 S250,26 300,14 C350,2 400,2 450,14 S550,26 600,14 L600,28 L0,28 Z"
                fill={palette.waveFrontFill}
              />
            </svg>
          </div>
        ) : null}
        <div
          className="h-full w-full"
          style={{ background: palette.liquidGradient }}
        />
      </div>
    </div>
  );
}
