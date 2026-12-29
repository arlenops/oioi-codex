import { ProviderIcon } from "@/components/ProviderIcon";
import { resolveModelBrandIcon } from "@/components/oioi/modelVisualMeta";
import { cn } from "@/lib/utils";

export interface ModelBrandBadgeProps {
  modelId: string;
  pricingIcon?: string | null;
  vendorName?: string | null;
  ownerBy?: string | null;
  size?: "xs" | "sm" | "md";
  className?: string;
}

const SIZE_CONFIG = {
  xs: { box: "h-6 w-6 rounded-lg", iconPx: 14 },
  sm: { box: "h-8 w-8 rounded-[11px]", iconPx: 18 },
  md: { box: "h-10 w-10 rounded-[14px]", iconPx: 22 },
} as const;

export function ModelBrandBadge({
  modelId,
  pricingIcon,
  vendorName,
  ownerBy,
  size = "sm",
  className,
}: ModelBrandBadgeProps) {
  const visual = resolveModelBrandIcon(modelId, {
    pricingIcon,
    vendorName,
    ownerBy,
  });
  const cfg = SIZE_CONFIG[size];

  return (
    <span
      data-model-brand-icon={visual.iconName ?? "fallback"}
      className={cn(
        "inline-flex shrink-0 items-center justify-center shadow-sm",
        cfg.box,
        visual.badgeClass,
        className,
      )}
    >
      <ProviderIcon
        icon={visual.iconName}
        name={visual.vendorName}
        size={cfg.iconPx}
        fallbackClassName="bg-transparent text-current"
      />
    </span>
  );
}
