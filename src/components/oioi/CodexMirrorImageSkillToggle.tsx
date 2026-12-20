import { useCallback, useContext, useEffect, useState } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { HoverTip } from "@/components/ui/hover-tip";
import { Switch } from "@/components/ui/switch";
import type { BuiltinSkillInfo } from "@/lib/api/skills";
import { toast } from "@/lib/toast";
import { extractErrorMessage } from "@/utils/errorUtils";
import {
  fetchBuiltinImageSkill,
  IMAGE_CAPABILITY_CHANGED_EVENT,
  isImageCapabilityActive,
  setCodexImageCapability,
} from "@/components/oioi/imageCapabilitySync";

export interface CodexMirrorImageSkillToggleProps {
  onSkillsMutated?: () => void;
}

export function CodexMirrorImageSkillToggle({
  onSkillsMutated,
}: CodexMirrorImageSkillToggleProps) {
  const { t } = useTranslation();
  const queryClient = useContext(QueryClientContext);
  const [imageSkillInfo, setImageSkillInfo] = useState<BuiltinSkillInfo | null>(
    null,
  );
  const [imageSkillEnabled, setImageSkillEnabled] = useState(false);
  const [savingImageSkill, setSavingImageSkill] = useState(false);

  const syncImageSkillInfo = useCallback((target: BuiltinSkillInfo | null) => {
    setImageSkillInfo(target);
    setImageSkillEnabled(isImageCapabilityActive(target));
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchBuiltinImageSkill()
      .then((latest) => {
        if (!cancelled) {
          syncImageSkillInfo(latest);
        }
      })
      .catch(() => undefined);

    const handleImageCapabilityChanged = (event: Event) => {
      const detail = (event as CustomEvent<BuiltinSkillInfo | null>).detail;
      if (detail) {
        syncImageSkillInfo(detail);
        return;
      }
      void fetchBuiltinImageSkill()
        .then((latest) => {
          if (!cancelled) {
            syncImageSkillInfo(latest);
          }
        })
        .catch(() => undefined);
    };

    window.addEventListener(
      IMAGE_CAPABILITY_CHANGED_EVENT,
      handleImageCapabilityChanged,
    );
    return () => {
      cancelled = true;
      window.removeEventListener(
        IMAGE_CAPABILITY_CHANGED_EVENT,
        handleImageCapabilityChanged,
      );
    };
  }, [syncImageSkillInfo]);

  const handleToggleImageSkill = async (checked: boolean) => {
    if (savingImageSkill) return;
    const prevEnabled = imageSkillEnabled;
    const prevInfo = imageSkillInfo;
    setImageSkillEnabled(checked);
    setSavingImageSkill(true);
    try {
      const latest = await setCodexImageCapability(checked, {
        prevInfo,
        force: true,
      });
      if (latest) {
        syncImageSkillInfo(latest);
      }
      void queryClient?.invalidateQueries({ queryKey: ["skills"] });
      void queryClient?.invalidateQueries({ queryKey: ["mcp"] });
      onSkillsMutated?.();
      toast.success(
        t(
          checked
            ? "oioiAccount.imageSkillEnabledToast"
            : "oioiAccount.imageSkillDisabledToast",
        ),
      );
    } catch (err) {
      setImageSkillEnabled(prevEnabled);
      setImageSkillInfo(prevInfo);
      toast.error(
        extractErrorMessage(err) || t("oioiAccount.imageSkillSaveFailed"),
      );
    } finally {
      setSavingImageSkill(false);
    }
  };

  return (
    <HoverTip content={t("oioiAccount.imageSkillTooltip")}>
      <div
        className="inline-flex items-center gap-1.5 rounded-full bg-black/[0.03] px-2 py-0.5 text-[11px] text-[#6e6e73] transition-colors hover:bg-black/[0.06] hover:text-[#1d1d1f] dark:bg-white/[0.05] dark:text-[#a1a1a6] dark:hover:bg-white/[0.1] dark:hover:text-white"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <span className="select-none whitespace-nowrap">
          {t("oioiAccount.imageSkillCompactLabel")}
        </span>
        <Switch
          size="sm"
          checked={imageSkillEnabled}
          disabled={savingImageSkill}
          onCheckedChange={(checked) => void handleToggleImageSkill(checked)}
          aria-label={t("oioiAccount.imageSkillLabel")}
          className="scale-90 data-[state=checked]:bg-emerald-500"
        />
      </div>
    </HoverTip>
  );
}
