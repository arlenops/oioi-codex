import { forwardRef, useId, type ButtonHTMLAttributes } from "react";
import { Play, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";

export interface OiOiHeroLaunchButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  theme: "oioi-blue" | "workbuddy-green";
  label: string;
  loading?: boolean;
}

export const OiOiHeroLaunchButton = forwardRef<
  HTMLButtonElement,
  OiOiHeroLaunchButtonProps
>(function OiOiHeroLaunchButton(
  {
    theme,
    label,
    loading = false,
    disabled = false,
    type = "button",
    className,
    ...restProps
  },
  ref,
) {
  const uid = useId().replace(/:/g, "");
  const sparkMainGradId = `${uid}-sparkGoldMain`;
  const sparkSubGradId = `${uid}-sparkGoldSub`;
  const oioiLogoGradId = `${uid}-oioiLogoGrad`;
  const oioiPupilGradId = `${uid}-oioiPupilGrad`;
  const wbCatHeadGradId = `${uid}-wbCatHeadGrad`;
  const wbCatInnerGradId = `${uid}-wbCatInnerGrad`;

  return (
    <button
      ref={ref}
      type={type}
      data-hover-theme={theme}
      disabled={disabled}
      className={cn(
        "hero-launch-btn inline-flex h-[50px] w-full cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap px-3 text-[13px] font-bold text-white disabled:pointer-events-none disabled:opacity-50 sm:gap-2 sm:px-4 sm:text-sm",
        className,
      )}
      {...restProps}
    >
      {/* Golden inspiration sparkle burst popping above top-right edge */}
      <span className="start-btn-sparkles" aria-hidden="true">
        <span className="spark-glow" />
        <span className="spark-rim-glow" />
        <svg
          viewBox="0 0 64 40"
          className="h-full w-full overflow-visible"
          fill="none"
        >
          <defs>
            <linearGradient
              id={sparkMainGradId}
              x1="20"
              y1="6"
              x2="44"
              y2="34"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#fefce8" />
              <stop offset="48%" stopColor="#facc15" />
              <stop offset="100%" stopColor="#d97706" />
            </linearGradient>
            <linearGradient id={sparkSubGradId} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fffbeb" />
              <stop offset="55%" stopColor="#fde047" />
              <stop offset="100%" stopColor="#f59e0b" />
            </linearGradient>
          </defs>

          <g className="spark-rays" stroke="#fde047" strokeLinecap="round">
            <line x1="32" y1="6.5" x2="32" y2="1" strokeWidth="2" />
            <line x1="20.5" y1="12.5" x2="16" y2="8.5" strokeWidth="1.7" />
            <line x1="43.5" y1="12.5" x2="48" y2="8.5" strokeWidth="1.7" />
            <line x1="17" y1="22.5" x2="11.5" y2="23.5" strokeWidth="1.5" />
            <line x1="47" y1="22.5" x2="52.5" y2="23.5" strokeWidth="1.5" />
          </g>

          <g className="spark-star spark-main">
            <path
              d="M32 6c1.05 7 3.7 10.3 10.8 14-7.1 3.7-9.75 7-10.8 14-1.05-7-3.7-10.3-10.8-14 7.1-3.7 9.75-7 10.8-14z"
              fill={`url(#${sparkMainGradId})`}
              stroke="#f59e0b"
              strokeWidth="0.6"
              strokeLinejoin="round"
            />
            <path
              d="M32 13.8c.42 2.95 1.55 4.35 4.5 6.2-2.95 1.85-4.08 3.25-4.5 6.2-.42-2.95-1.55-4.35-4.5-6.2 2.95-1.85 4.08-3.25 4.5-6.2z"
              fill="#ffffff"
              opacity="0.92"
            />
          </g>

          <g className="spark-star spark-sub-left">
            <path
              d="M13 13c.55 3.4 1.8 5 5.2 6.8-3.4 1.8-4.65 3.4-5.2 6.8-.55-3.4-1.8-5-5.2-6.8 3.4-1.8 4.65-3.4 5.2-6.8z"
              fill={`url(#${sparkSubGradId})`}
            />
          </g>

          <g className="spark-star spark-sub-right">
            <path
              d="M51 8.5c.46 3.1 1.6 4.5 4.6 6.1-3 1.6-4.14 3-4.6 6.1-.46-3.1-1.6-4.5-4.6-6.1 3-1.6 4.14-3 4.6-6.1z"
              fill={`url(#${sparkSubGradId})`}
            />
          </g>

          <circle
            className="spark-mote mote-1"
            cx="22"
            cy="7.5"
            r="1.7"
            fill="#fef08a"
          />
          <circle
            className="spark-mote mote-2"
            cx="43.5"
            cy="26"
            r="1.5"
            fill="#facc15"
          />
          <circle
            className="spark-mote mote-3"
            cx="54.5"
            cy="27"
            r="1.3"
            fill="#fde68a"
          />
          <circle
            className="spark-mote mote-4"
            cx="10"
            cy="28.5"
            r="1.3"
            fill="#fef08a"
          />
        </svg>
      </span>

      {/* Clipped animated wash + sheen + dual mode peeking mascots */}
      <span className="start-btn-clip" aria-hidden="true">
        <span className="start-btn-fill" />
        <span className="start-btn-sheen" />

        {/* Codex / Default: OiOi Cloud & Big-Eyed Logo Mascot */}
        <svg
          className="start-btn-mascot mascot-oioi"
          viewBox="0 0 140 94"
          fill="none"
        >
          <defs>
            <linearGradient
              id={oioiLogoGradId}
              x1="18"
              y1="16"
              x2="118"
              y2="76"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.99" />
              <stop offset="100%" stopColor="#eef4ff" stopOpacity="0.94" />
            </linearGradient>
            <linearGradient id={oioiPupilGradId} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#2563eb" />
              <stop offset="100%" stopColor="#1246d8" />
            </linearGradient>
          </defs>

          <g fill="#ffffff" opacity="0.24">
            <circle cx="30" cy="44" r="17" />
            <circle cx="63" cy="28" r="24" />
            <circle cx="96" cy="36" r="20" />
            <circle cx="111" cy="56" r="18" />
            <circle cx="84" cy="68" r="21" />
            <circle cx="44" cy="64" r="22" />
            <ellipse cx="70" cy="52" rx="38" ry="22" />
          </g>

          <g className="oioi-spark-dashes" fill={`url(#${oioiLogoGradId})`}>
            <rect
              x="17.8"
              y="20"
              width="11"
              height="5"
              rx="2.5"
              transform="rotate(56 23.3 22.5)"
            />
            <rect
              x="10.2"
              y="29"
              width="11"
              height="5"
              rx="2.5"
              transform="rotate(30 15.7 31.5)"
            />
          </g>

          <g>
            <circle cx="38" cy="50" r="20.5" fill={`url(#${oioiLogoGradId})`} />
            <circle
              cx="38.2"
              cy="49.8"
              r="10.8"
              fill={`url(#${oioiPupilGradId})`}
            />
            <ellipse
              cx="35"
              cy="46.8"
              rx="3.9"
              ry="2.7"
              transform="rotate(-28 35 46.8)"
              fill="#ffffff"
            />
          </g>

          <g
            transform="translate(68, 50.5) rotate(-11)"
            fill={`url(#${oioiLogoGradId})`}
          >
            <rect x="-5.4" y="-20" width="10.8" height="10.2" rx="4.2" />
            <rect x="-5.4" y="-6.6" width="10.8" height="25.8" rx="4.2" />
          </g>

          <g>
            <circle
              cx="93.5"
              cy="54.5"
              r="14.2"
              fill={`url(#${oioiLogoGradId})`}
            />
            <circle
              cx="93.7"
              cy="54.3"
              r="7.5"
              fill={`url(#${oioiPupilGradId})`}
            />
            <ellipse
              cx="91.4"
              cy="52"
              rx="2.8"
              ry="2"
              transform="rotate(-26 91.4 52)"
              fill="#ffffff"
            />
          </g>

          <g
            transform="translate(116.5, 49.5) rotate(-5)"
            fill={`url(#${oioiLogoGradId})`}
          >
            <rect x="-5.4" y="-21" width="10.8" height="10.2" rx="4.2" />
            <rect x="-5.4" y="-7.6" width="10.8" height="27.2" rx="4.2" />
          </g>
        </svg>

        {/* WorkBuddy: Cute White Cat-Ear Robot Silhouette */}
        <svg
          className="start-btn-mascot mascot-workbuddy"
          viewBox="0 0 112 94"
          fill="none"
        >
          <defs>
            <linearGradient
              id={wbCatHeadGradId}
              x1="18"
              y1="10"
              x2="90"
              y2="86"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.98" />
              <stop offset="60%" stopColor="#eafff8" stopOpacity="0.88" />
              <stop offset="100%" stopColor="#a7f3d0" stopOpacity="0.58" />
            </linearGradient>
            <linearGradient
              id={wbCatInnerGradId}
              x1="56"
              y1="26"
              x2="56"
              y2="88"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#05a882" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#017a5e" stopOpacity="0.14" />
            </linearGradient>
          </defs>

          <path
            d="M17 88 C12 67 13 48 23 38 L22 19 C22 11.8 29.4 8.6 35 13.4 L47 23.6 C53 22 59 22 65 23.6 L77 13.4 C82.6 8.6 90 11.8 90 19 L89 38 C99 48 100 67 95 88"
            stroke={`url(#${wbCatHeadGradId})`}
            strokeWidth="11"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill={`url(#${wbCatInnerGradId})`}
          />

          <rect x="38" y="47" width="8.6" height="19" rx="4.3" fill="#ffffff" />
          <rect
            x="65.4"
            y="47"
            width="8.6"
            height="19"
            rx="4.3"
            fill="#ffffff"
          />
        </svg>
      </span>

      {/* Foreground content */}
      <span
        aria-hidden="true"
        className="start-btn-play-badge relative z-10 flex h-5 w-5 shrink-0 items-center justify-center rounded-md"
      >
        {loading ? (
          <RefreshCw className="h-3 w-3 animate-spin" strokeWidth={2.2} />
        ) : (
          <Play className="ml-0.5 h-3 w-3 fill-current" strokeWidth={2} />
        )}
      </span>
      <span className="relative z-10">{label}</span>
      {!loading ? (
        <span
          aria-hidden="true"
          className="start-btn-arrow relative z-10 shrink-0"
        >
          →
        </span>
      ) : null}
    </button>
  );
});
