import { useCallback, useEffect, useId, useRef, useState } from "react";

export interface QuotaWaterBurstRequest {
  nonce: number;
  originLeftPct?: number;
  count?: number;
}

export interface OiOiQuotaWaterLayerProps {
  availablePct: number;
  theme: "emerald" | "blue";
  compact?: boolean;
  barId: "weekly" | "total";
  refilling?: boolean;
  animationCycle?: number;
  burstRequest?: QuotaWaterBurstRequest | null;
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
  },
  blue: {
    liquidGradient:
      "linear-gradient(125deg, #2563eb 0%, #3b82f6 38%, #6366f1 74%, #7c3aed 100%)",
    waveStops: ["#3b82f6", "#6366f1", "#818cf8"],
    waveBackFill: "rgba(99, 102, 241, 0.34)",
  },
  red: {
    liquidGradient:
      "linear-gradient(125deg, #dc2626 0%, #ef4444 45%, #f97316 100%)",
    waveStops: ["#ef4444", "#f43f5e", "#fb923c"],
    waveBackFill: "rgba(239, 68, 68, 0.34)",
  },
} as const;

interface FlatBubblePreset {
  left: number;
  size: number;
  duration: number;
  delay: number;
  sway: number;
  opacity: number;
  micro: boolean;
  anim: "bubbleRiseSwayA" | "bubbleRiseSwayB";
}

// 8 calm persistent bubbles matching the minimalist flat prototype:
// 3 solid translucent micro dots + 5 thin outlined rings
const FLAT_BUBBLE_PRESETS: readonly FlatBubblePreset[] = [
  {
    left: 10,
    size: 5,
    duration: 13.6,
    delay: -2.4,
    sway: 4,
    opacity: 0.44,
    micro: true,
    anim: "bubbleRiseSwayA",
  },
  {
    left: 22,
    size: 9,
    duration: 15.2,
    delay: -8.6,
    sway: 5,
    opacity: 0.46,
    micro: false,
    anim: "bubbleRiseSwayB",
  },
  {
    left: 36,
    size: 6,
    duration: 11.8,
    delay: -4.1,
    sway: 4,
    opacity: 0.42,
    micro: true,
    anim: "bubbleRiseSwayA",
  },
  {
    left: 49,
    size: 11,
    duration: 14.8,
    delay: -10.3,
    sway: 6,
    opacity: 0.4,
    micro: false,
    anim: "bubbleRiseSwayB",
  },
  {
    left: 62,
    size: 7,
    duration: 12.6,
    delay: -1.5,
    sway: 4,
    opacity: 0.48,
    micro: false,
    anim: "bubbleRiseSwayA",
  },
  {
    left: 74,
    size: 5,
    duration: 10.4,
    delay: -6.8,
    sway: 3,
    opacity: 0.44,
    micro: true,
    anim: "bubbleRiseSwayB",
  },
  {
    left: 84,
    size: 10,
    duration: 15.6,
    delay: -12.0,
    sway: 5,
    opacity: 0.38,
    micro: false,
    anim: "bubbleRiseSwayA",
  },
  {
    left: 93,
    size: 7,
    duration: 13.2,
    delay: -5.2,
    sway: 4,
    opacity: 0.42,
    micro: false,
    anim: "bubbleRiseSwayB",
  },
];

// Evenly spaced 6 bubbles for compact dual-tank cards
const COMPACT_FLAT_BUBBLE_PRESETS: readonly FlatBubblePreset[] = [
  FLAT_BUBBLE_PRESETS[0],
  FLAT_BUBBLE_PRESETS[1],
  FLAT_BUBBLE_PRESETS[3],
  FLAT_BUBBLE_PRESETS[4],
  FLAT_BUBBLE_PRESETS[5],
  FLAT_BUBBLE_PRESETS[6],
];

const REFILL_BUBBLE_LEFTS = [16, 28, 42, 55, 68, 80] as const;

interface BurstBubble {
  id: number;
  leftPct: number;
  size: number;
  duration: number;
  delay: number;
  sway: number;
  opacity: number;
  micro: boolean;
  anim: "bubbleRiseSwayA" | "bubbleRiseSwayB";
}

interface SurfaceRipple {
  id: number;
  leftPct: number;
  size: number;
}

export function OiOiQuotaWaterLayer({
  availablePct,
  theme,
  compact = false,
  barId,
  refilling = false,
  animationCycle = 0,
  burstRequest = null,
}: OiOiQuotaWaterLayerProps) {
  const gradUid = useId().replace(/:/g, "");
  const { clampedPct, isEmpty, isFull, visualHeightPct } =
    computeQuotaWaterMetrics(availablePct);
  const [rising, setRising] = useState(false);
  const [burstBubbles, setBurstBubbles] = useState<BurstBubble[]>([]);
  const [surfaceRipples, setSurfaceRipples] = useState<SurfaceRipple[]>([]);

  const timersRef = useRef<Set<number>>(new Set());
  const nextIdRef = useRef(1);
  const prevCycleRef = useRef(animationCycle);
  const prevRefillingRef = useRef(refilling);
  const lastBurstNonceRef = useRef(0);

  const scheduleTimeout = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timersRef.current.delete(id);
      fn();
    }, ms);
    timersRef.current.add(id);
    return id;
  }, []);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const id of timers) {
        window.clearTimeout(id);
      }
      timers.clear();
    };
  }, []);

  const spawnBubbleBurst = useCallback(
    (count = 4, originLeftPct = 50) => {
      if (isEmpty) return;
      const total = Math.max(2, Math.min(6, Math.round(count)));
      const created: BurstBubble[] = [];
      for (let i = 0; i < total; i++) {
        const isMicro = i % 2 === 0;
        const spread = (Math.random() - 0.5) * 20;
        const leftPct = Math.max(6, Math.min(94, originLeftPct + spread));
        const size = isMicro ? 4 + Math.random() * 2.5 : 7 + Math.random() * 4;
        const duration = 3.2 + Math.random() * 1.9;
        const delay = i * 0.14;
        const sway = Number((3 + Math.random() * 4).toFixed(1));
        const id = nextIdRef.current++;

        created.push({
          id,
          leftPct: Number(leftPct.toFixed(1)),
          size: Number(size.toFixed(1)),
          duration: Number(duration.toFixed(2)),
          delay: Number(delay.toFixed(2)),
          sway,
          opacity: isMicro ? 0.52 : 0.48,
          micro: isMicro,
          anim: i % 2 === 0 ? "bubbleRiseSwayA" : "bubbleRiseSwayB",
        });

        if (i === 1 || i === total - 1) {
          const rippleDelayMs = Math.round((duration + delay) * 820);
          const rippleSize = isMicro ? 10 : 14;
          const clampedLeft = Math.max(4, Math.min(96, leftPct));
          scheduleTimeout(() => {
            const rippleId = nextIdRef.current++;
            setSurfaceRipples((prev) => [
              ...prev,
              { id: rippleId, leftPct: clampedLeft, size: rippleSize },
            ]);
            scheduleTimeout(() => {
              setSurfaceRipples((prev) =>
                prev.filter((r) => r.id !== rippleId),
              );
            }, 1350);
          }, rippleDelayMs);
        }

        const removeDelayMs = Math.round((duration + delay) * 1000) + 300;
        scheduleTimeout(() => {
          setBurstBubbles((prev) => prev.filter((b) => b.id !== id));
        }, removeDelayMs);
      }

      setBurstBubbles((prev) => [...prev, ...created]);
    },
    [isEmpty, scheduleTimeout],
  );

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

  useEffect(() => {
    const prevCycle = prevCycleRef.current;
    prevCycleRef.current = animationCycle;
    if (!isEmpty && animationCycle > 1 && animationCycle !== prevCycle) {
      spawnBubbleBurst(5, 50);
    }
  }, [animationCycle, isEmpty, spawnBubbleBurst]);

  useEffect(() => {
    const prevRefilling = prevRefillingRef.current;
    prevRefillingRef.current = refilling;
    if (!isEmpty && refilling && !prevRefilling) {
      spawnBubbleBurst(5, 50);
    }
  }, [isEmpty, refilling, spawnBubbleBurst]);

  useEffect(() => {
    if (!burstRequest || burstRequest.nonce <= 0) return;
    if (burstRequest.nonce === lastBurstNonceRef.current) return;
    lastBurstNonceRef.current = burstRequest.nonce;
    if (!isEmpty) {
      spawnBubbleBurst(
        burstRequest.count ?? 4,
        burstRequest.originLeftPct ?? 50,
      );
    }
  }, [burstRequest, isEmpty, spawnBubbleBurst]);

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
  const persistentBubbles = compact
    ? COMPACT_FLAT_BUBBLE_PRESETS
    : FLAT_BUBBLE_PRESETS;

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
          {/* Subtle bottom gradient tint for crisp white numeral legibility */}
          {!isEmpty ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/15 to-transparent" />
          ) : null}

          {!isEmpty ? (
            <>
              <div
                data-underwater-bubbles="persistent"
                className="pointer-events-none absolute inset-0 overflow-hidden"
              >
                {persistentBubbles.map((b, idx) => (
                  <span
                    key={idx}
                    className={
                      b.micro
                        ? "underwater-bubble bubble-micro"
                        : "underwater-bubble"
                    }
                    style={{
                      left: `${b.left}%`,
                      width: `${b.size}px`,
                      height: `${b.size}px`,
                      ["--b-sway" as string]: `${b.sway}px`,
                      ["--b-opacity" as string]: String(b.opacity),
                      animation: `${b.anim} ${b.duration}s ease-in-out ${b.delay}s infinite`,
                    }}
                  />
                ))}
              </div>

              <div
                data-underwater-bubbles="burst"
                className="pointer-events-none absolute inset-0 overflow-hidden"
              >
                {burstBubbles.map((b) => (
                  <span
                    key={b.id}
                    className={
                      b.micro
                        ? "underwater-bubble bubble-micro"
                        : "underwater-bubble"
                    }
                    style={{
                      left: `${b.leftPct}%`,
                      width: `${b.size}px`,
                      height: `${b.size}px`,
                      ["--b-sway" as string]: `${b.sway}px`,
                      ["--b-opacity" as string]: String(b.opacity),
                      animation: `${b.anim} ${b.duration}s ease-out ${b.delay}s forwards`,
                    }}
                  />
                ))}
              </div>
            </>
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

        {/* Waterline ripple rings when larger burst bubbles pop */}
        {!isEmpty ? (
          <div
            data-underwater-ripples=""
            className="pointer-events-none absolute inset-x-0 top-0 h-2"
          >
            {surfaceRipples.map((ring) => (
              <span
                key={ring.id}
                className="surface-pop-ring"
                style={{
                  left: `calc(${ring.leftPct}% - ${ring.size / 2}px)`,
                  width: `${ring.size}px`,
                  height: `${Math.round(ring.size * 0.45)}px`,
                }}
              />
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
