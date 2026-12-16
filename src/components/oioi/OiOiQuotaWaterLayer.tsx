export interface OiOiQuotaWaterLayerProps {
  availablePct: number;
  theme: "emerald" | "blue";
  compact?: boolean;
  barId: "weekly" | "total";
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
  const safePct = Number.isFinite(availablePct) ? availablePct : 0;
  const clampedPct = Math.min(100, Math.max(0, safePct));
  const visualHeight = clampedPct <= 0 ? 0 : 10 + clampedPct * 0.56;
  const effectiveTheme: "emerald" | "blue" | "red" =
    clampedPct < 20 ? "red" : theme;
  const palette = LIQUID_PALETTE[effectiveTheme];
  const waveHeightClass = compact ? "h-3.5" : "h-5";

  return (
    <div
      aria-hidden="true"
      data-quota-bar={barId}
      data-quota-theme={effectiveTheme}
      className="pointer-events-none absolute inset-0 z-0 select-none overflow-hidden"
    >
      <div
        className="water-tank-slosh absolute -bottom-7 -left-[14%] -right-[14%] transition-all duration-700 ease-out"
        style={{ height: `calc(${visualHeight.toFixed(1)}% + 28px)` }}
      >
        {clampedPct > 0 ? (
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
