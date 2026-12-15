import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Loader2,
  Sparkles,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type {
  OiOiModelPricingView,
  OiOiPricingModelItem,
} from "@/lib/api/oioiAccount";
import {
  formatPrice,
  formatRatioMultiplier,
  formatTokenThreshold,
  parseModelPricing,
  type CurrencyDisplay,
  type EffectiveGroupInfo,
  type PricingUnit,
  type TokenTierRates,
} from "@/components/models/pricingParser";
import { cn } from "@/lib/utils";

export interface ModelDetailDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  model: OiOiPricingModelItem | null;
  pricing: OiOiModelPricingView | null;
  vendorName?: string;
  effectiveGroup: EffectiveGroupInfo;
  unit: PricingUnit;
  currency: CurrencyDisplay;
  isActiveModel: boolean;
  canSetDefault: boolean;
  settingModel: boolean;
  onSetDefault: (modelName: string) => void;
  onOpenWeb?: () => void;
  onCopyName: (modelName: string) => void;
}

export function ModelDetailDialog({
  open,
  onOpenChange,
  model,
  pricing,
  vendorName,
  effectiveGroup,
  unit,
  currency,
  isActiveModel,
  canSetDefault,
  settingModel,
  onSetDefault,
  onOpenWeb,
  onCopyName,
}: ModelDetailDialogProps) {
  const { t } = useTranslation();
  const [showRawExpr, setShowRawExpr] = useState(false);

  useEffect(() => {
    setShowRawExpr(false);
  }, [model?.modelName, open]);

  if (!model || !pricing) {
    return null;
  }

  const parsed = parseModelPricing(model);
  const unitLabel =
    unit === "1K"
      ? t("modelsPage.perThousandSuffix")
      : t("modelsPage.perMillionSuffix");

  const getTierHeading = (tier: TokenTierRates, totalTiers: number) => {
    if (tier.conditionKind === "lte" && tier.thresholdTokens) {
      return t("modelsPage.detail.tierStandardContext", {
        condition: t("modelsPage.tierLteHint", {
          tokens: formatTokenThreshold(tier.thresholdTokens),
        }),
      });
    }
    if (tier.conditionKind === "gt" && tier.thresholdTokens) {
      return t("modelsPage.detail.tierLongContext", {
        condition: t("modelsPage.tierGtHint", {
          tokens: formatTokenThreshold(tier.thresholdTokens),
        }),
      });
    }
    if (totalTiers === 1) {
      return t("modelsPage.detail.tierDefault");
    }
    return tier.name;
  };

  const renderTierMetrics = (tier: TokenTierRates) => {
    const entries: { label: string; value: number | undefined }[] = [
      { label: t("modelsPage.inputRateLabel"), value: tier.inputPer1M },
      { label: t("modelsPage.outputRateLabel"), value: tier.outputPer1M },
      { label: t("modelsPage.cacheReadRateLabel"), value: tier.cacheReadPer1M },
      {
        label: t("modelsPage.cacheCreateRateLabel"),
        value: tier.cacheCreatePer1M,
      },
      {
        label: t("modelsPage.cacheCreate1hRateLabel"),
        value: tier.cacheCreate1hPer1M,
      },
      {
        label: t("modelsPage.cacheCreate12hRateLabel"),
        value: tier.cacheCreate12hPer1M,
      },
      {
        label: t("modelsPage.audioInputRateLabel"),
        value: tier.audioInputPer1M,
      },
      {
        label: t("modelsPage.audioOutputRateLabel"),
        value: tier.audioOutputPer1M,
      },
    ];
    return entries.filter((entry) => entry.value !== undefined);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader className="border-b border-black/[0.06] dark:border-white/[0.08]">
          <div className="flex flex-wrap items-center gap-2 pr-6">
            <DialogTitle className="font-mono text-base font-semibold text-[#0d0d0d] dark:text-white">
              {model.modelName}
            </DialogTitle>
            <button
              type="button"
              onClick={() => onCopyName(model.modelName)}
              title={t("modelsPage.copyModelName")}
              aria-label={t("modelsPage.copyModelName")}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[#6e6e6e] transition-colors hover:bg-black/[0.06] hover:text-[#0d0d0d] dark:text-[#999] dark:hover:bg-white/[0.1] dark:hover:text-white"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
            {vendorName && (
              <span className="rounded-full bg-[#f4f4f2] px-2.5 py-0.5 text-[11px] font-medium text-[#525252] dark:bg-[#222222] dark:text-[#c4c4c4]">
                {vendorName}
              </span>
            )}
            {parsed.isDynamic && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/12 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                <Sparkles className="h-3 w-3" />
                {t("modelsPage.dynamicBadge")}
              </span>
            )}
            {isActiveModel && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                <Check className="h-3 w-3" />
                {t("modelsPage.defaultBadge")}
              </span>
            )}
          </div>
          {model.description && (
            <DialogDescription className="pt-1 text-xs leading-relaxed text-[#6e6e6e] dark:text-[#999]">
              {model.description}
            </DialogDescription>
          )}
        </DialogHeader>

        <div className="flex-auto min-h-0 space-y-5 overflow-y-auto px-6 py-4">
          {/* Tiered / Per-call Pricing Breakdown */}
          <section className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="m-0 text-xs font-semibold uppercase tracking-wider text-[#6e6e6e] dark:text-[#999]">
                {t("modelsPage.detail.billingOverview")}
              </h3>
              <span className="text-xs text-[#6e6e6e] dark:text-[#999]">
                {effectiveGroup.group
                  ? t("modelsPage.detail.appliedMultiplier", {
                      group: effectiveGroup.group,
                      ratio: formatRatioMultiplier(effectiveGroup.ratio),
                      unit: unitLabel,
                    })
                  : t("modelsPage.detail.noGroupMultiplier", {
                      unit: unitLabel,
                    })}
              </span>
            </div>

            {parsed.kind === "perCall" ? (
              <div className="space-y-3 rounded-2xl border border-black/[0.06] bg-[#fafaf9] p-4 dark:border-white/[0.08] dark:bg-[#1c1c1c]">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <div className="text-[11px] text-[#6e6e6e] dark:text-[#999]">
                      {t("modelsPage.perCallRateLabel")}
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#0d0d0d] dark:text-white">
                      {formatPrice(
                        parsed.baseCallPrice ?? model.modelPrice,
                        effectiveGroup.ratio,
                        unit,
                        currency,
                        "perCall",
                      )}{" "}
                      <span className="text-xs font-normal text-[#6e6e6e] dark:text-[#999]">
                        {t("modelsPage.perCallUnitSuffix")}
                      </span>
                    </div>
                  </div>
                  {parsed.dynamicMultiplierFactor !== undefined && (
                    <div>
                      <div className="text-[11px] text-[#6e6e6e] dark:text-[#999]">
                        {t("modelsPage.fourKRateLabel")}
                      </div>
                      <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#0d0d0d] dark:text-white">
                        {formatPrice(
                          (parsed.baseCallPrice ?? model.modelPrice) *
                            parsed.dynamicMultiplierFactor,
                          effectiveGroup.ratio,
                          unit,
                          currency,
                          "perCall",
                        )}{" "}
                        <span className="text-xs font-normal text-[#6e6e6e] dark:text-[#999]">
                          {t("modelsPage.perCallUnitSuffix")}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
                {parsed.isDynamic && (
                  <p className="m-0 text-xs text-[#6e6e6e] dark:text-[#999]">
                    {parsed.dynamicMultiplierHint === "4k" &&
                    parsed.dynamicMultiplierFactor !== undefined
                      ? t("modelsPage.detail.dynamicHintPerCall", {
                          factor: parsed.dynamicMultiplierFactor,
                        })
                      : t("modelsPage.detail.dynamicHintGeneral")}
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {parsed.tiers.map((tier) => {
                  const metrics = renderTierMetrics(tier);
                  return (
                    <div
                      key={`${tier.name}-${tier.conditionKind ?? "base"}`}
                      className="rounded-2xl border border-black/[0.06] bg-[#fafaf9] p-4 dark:border-white/[0.08] dark:bg-[#1c1c1c]"
                    >
                      <div className="mb-2.5 flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#0d0d0d] dark:text-white">
                          {getTierHeading(tier, parsed.tiers.length)}
                        </span>
                        <span className="font-mono text-[11px] text-[#6e6e6e] dark:text-[#999]">
                          {unitLabel}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                        {metrics.map((metric) => (
                          <div key={metric.label}>
                            <div className="text-[11px] text-[#6e6e6e] dark:text-[#999]">
                              {metric.label}
                            </div>
                            <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#0d0d0d] dark:text-white">
                              {formatPrice(
                                metric.value,
                                effectiveGroup.ratio,
                                unit,
                                currency,
                                "token",
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Group Multiplier Comparison */}
          {model.enableGroups.length > 0 && (
            <section className="space-y-2.5">
              <h3 className="m-0 text-xs font-semibold uppercase tracking-wider text-[#6e6e6e] dark:text-[#999]">
                {t("modelsPage.detail.groupComparisonTitle")}
              </h3>
              <div className="overflow-hidden rounded-2xl border border-black/[0.06] dark:border-white/[0.08]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="bg-[#f4f4f2] text-[#525252] dark:bg-[#1c1c1c] dark:text-[#a3a3a3]">
                    <tr>
                      <th className="px-3.5 py-2 font-medium">
                        {t("modelsPage.detail.groupCol")}
                      </th>
                      <th className="px-3.5 py-2 font-medium">
                        {t("modelsPage.detail.ratioCol")}
                      </th>
                      <th className="px-3.5 py-2 font-medium">
                        {t("modelsPage.detail.rateCol")}
                      </th>
                      <th className="hidden px-3.5 py-2 font-medium sm:table-cell">
                        {t("modelsPage.detail.descCol")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                    {model.enableGroups.map((group) => {
                      const ratio = pricing.groupRatio[group] ?? 1;
                      const isCurrentGroup = effectiveGroup.group === group;
                      const groupDesc =
                        pricing.usableGroup[group]?.trim() ||
                        t("modelsPage.detail.noGroupDesc");
                      const primaryRate =
                        parsed.kind === "perCall"
                          ? `${formatPrice(
                              parsed.baseCallPrice ?? model.modelPrice,
                              ratio,
                              unit,
                              currency,
                              "perCall",
                            )} ${t("modelsPage.perCallUnitSuffix")}`
                          : `${formatPrice(
                              parsed.tiers[0]?.inputPer1M,
                              ratio,
                              unit,
                              currency,
                              "token",
                            )} / ${formatPrice(
                              parsed.tiers[0]?.outputPer1M,
                              ratio,
                              unit,
                              currency,
                              "token",
                            )} ${unitLabel}`;

                      return (
                        <tr
                          key={group}
                          className={cn(
                            isCurrentGroup &&
                              "bg-[#f9f9f8] dark:bg-white/[0.04]",
                          )}
                        >
                          <td className="px-3.5 py-2 font-mono font-medium text-[#0d0d0d] dark:text-white">
                            {group}
                          </td>
                          <td className="px-3.5 py-2 font-mono tabular-nums text-[#525252] dark:text-[#c4c4c4]">
                            {formatRatioMultiplier(ratio)}
                          </td>
                          <td className="px-3.5 py-2 font-mono tabular-nums text-[#0d0d0d] dark:text-white">
                            {primaryRate}
                          </td>
                          <td className="hidden px-3.5 py-2 text-[#6e6e6e] dark:text-[#999] sm:table-cell">
                            {groupDesc}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Supported Endpoints */}
          {model.supportedEndpointTypes.length > 0 && (
            <section className="space-y-2.5">
              <h3 className="m-0 text-xs font-semibold uppercase tracking-wider text-[#6e6e6e] dark:text-[#999]">
                {t("modelsPage.detail.endpointsTitle")}
              </h3>
              <div className="flex flex-wrap gap-2">
                {model.supportedEndpointTypes.map((ep) => {
                  const info = pricing.supportedEndpoint[ep];
                  return (
                    <div
                      key={ep}
                      className="inline-flex items-center gap-2 rounded-xl border border-black/[0.06] bg-[#fafaf9] px-3 py-1.5 text-xs dark:border-white/[0.08] dark:bg-[#1c1c1c]"
                    >
                      <span className="font-medium text-[#0d0d0d] dark:text-white">
                        {ep}
                      </span>
                      {info?.path && (
                        <span className="font-mono text-[11px] text-[#6e6e6e] dark:text-[#999]">
                          {info.method ? `${info.method} ` : ""}
                          {info.path}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Collapsible Raw Billing Expression */}
          {parsed.isDynamic && parsed.rawExpr && (
            <section className="space-y-2">
              <button
                type="button"
                onClick={() => setShowRawExpr((prev) => !prev)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#525252] transition-colors hover:text-[#0d0d0d] dark:text-[#a3a3a3] dark:hover:text-white"
              >
                {showRawExpr ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
                <span>
                  {showRawExpr
                    ? t("modelsPage.detail.rawExprToggleHide")
                    : t("modelsPage.detail.rawExprToggleShow")}
                </span>
              </button>
              {showRawExpr && (
                <pre className="m-0 overflow-x-auto whitespace-pre-wrap break-all rounded-xl border border-black/[0.06] bg-[#f4f4f2] p-3 font-mono text-[11px] leading-relaxed text-[#262626] dark:border-white/[0.08] dark:bg-[#141414] dark:text-[#d4d4d4]">
                  {parsed.rawExpr}
                </pre>
              )}
            </section>
          )}
        </div>

        <DialogFooter
          className={cn(
            "border-t border-black/[0.06] dark:border-white/[0.08]",
            onOpenWeb ? "justify-between" : "justify-end",
          )}
        >
          {onOpenWeb ? (
            <button
              type="button"
              onClick={onOpenWeb}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#f4f4f2] px-3.5 py-2 text-xs font-medium text-[#0d0d0d] transition-colors hover:bg-black/[0.08] dark:bg-[#222222] dark:text-white dark:hover:bg-white/[0.14]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>{t("modelsPage.openWebPricing")}</span>
            </button>
          ) : null}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="inline-flex items-center rounded-full px-3.5 py-2 text-xs font-medium text-[#525252] transition-colors hover:bg-black/[0.06] hover:text-[#0d0d0d] dark:text-[#a3a3a3] dark:hover:bg-white/[0.1] dark:hover:text-white"
            >
              {t("modelsPage.detail.close")}
            </button>
            {canSetDefault && (
              <button
                type="button"
                disabled={isActiveModel || settingModel}
                onClick={() => onSetDefault(model.modelName)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium transition-opacity",
                  isActiveModel
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                    : "bg-[#0d0d0d] text-white hover:opacity-85 dark:bg-white dark:text-[#0d0d0d]",
                  "disabled:pointer-events-none disabled:opacity-60",
                )}
              >
                {settingModel ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>{t("modelsPage.settingDefaultButton")}</span>
                  </>
                ) : isActiveModel ? (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    <span>{t("modelsPage.inUseButton")}</span>
                  </>
                ) : (
                  <span>{t("modelsPage.setDefaultButton")}</span>
                )}
              </button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
