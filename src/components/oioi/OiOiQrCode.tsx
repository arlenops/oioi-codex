import { useMemo } from "react";
import QRCode from "qrcode";
import { cn } from "@/lib/utils";

export interface OiOiQrCodeProps {
  value: string;
  size?: number;
  alt?: string;
  className?: string;
  quietZone?: number;
}

interface QrMatrixPath {
  dimension: number;
  pathData: string;
}

function buildQrSvgPath(value: string, quietZone: number): QrMatrixPath | null {
  try {
    const qr = QRCode.create(value, { errorCorrectionLevel: "M" });
    const count = qr.modules.size;
    if (!count || count <= 0) return null;
    const parts: string[] = [];
    for (let row = 0; row < count; row += 1) {
      for (let col = 0; col < count; col += 1) {
        if (qr.modules.get(row, col)) {
          parts.push(`M${col + quietZone},${row + quietZone}h1v1h-1z`);
        }
      }
    }
    return {
      dimension: count + quietZone * 2,
      pathData: parts.join(""),
    };
  } catch {
    return null;
  }
}

export function OiOiQrCode({
  value,
  size = 184,
  alt = "Payment QR Code",
  className,
  quietZone = 3,
}: OiOiQrCodeProps) {
  const trimmed = value.trim();
  const isDataImage = /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);/i.test(
    trimmed,
  );

  const svgModel = useMemo(() => {
    if (!trimmed || isDataImage) return null;
    return buildQrSvgPath(trimmed, quietZone);
  }, [trimmed, isDataImage, quietZone]);

  if (!trimmed) {
    return (
      <div
        data-testid="oioi-qr-empty"
        style={{ width: size, height: size }}
        className={cn(
          "flex items-center justify-center rounded-2xl border border-dashed border-black/15 bg-black/[0.02] text-center text-[11px] text-[#86868b]",
          className,
        )}
      >
        {alt}
      </div>
    );
  }

  if (isDataImage) {
    return (
      <img
        data-testid="oioi-qr-image"
        src={trimmed}
        alt={alt}
        width={size}
        height={size}
        className={cn(
          "rounded-xl bg-white object-contain p-2 shadow-sm",
          className,
        )}
        style={{ width: size, height: size }}
      />
    );
  }

  if (!svgModel) {
    return (
      <div
        data-testid="oioi-qr-empty"
        style={{ width: size, height: size }}
        className={cn(
          "flex items-center justify-center rounded-2xl border border-dashed border-black/15 bg-black/[0.02] text-center text-[11px] text-[#86868b]",
          className,
        )}
      >
        {alt}
      </div>
    );
  }

  return (
    <svg
      data-testid="oioi-qr-svg"
      role="img"
      aria-label={alt}
      width={size}
      height={size}
      viewBox={`0 0 ${svgModel.dimension} ${svgModel.dimension}`}
      shapeRendering="crispEdges"
      className={cn("rounded-xl bg-white shadow-sm", className)}
    >
      <rect
        width={svgModel.dimension}
        height={svgModel.dimension}
        fill="#fff"
      />
      <path d={svgModel.pathData} fill="#111827" />
    </svg>
  );
}
