import React, { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowUpCircle,
  Check,
  ChevronDown,
  Download,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { oioiAccountApi } from "@/lib/api/oioiAccount";
import type { BuiltinSkillInfo, InstalledSkill } from "@/hooks/useSkills";
import { cn } from "@/lib/utils";

const DEFAULT_IMAGE_MODEL_PRESETS = [
  "chatgpt-image",
  "gpt-image-1.5",
  "gpt-image-1",
  "gpt-image-1-mini",
  "dall-e-3",
];

const IMAGE_MODEL_HINT_PATTERN =
  /(?:^|[-_./])(?:chatgpt-image|gpt-image|dall-e|dalle|flux|midjourney|mj|ideogram|imagen|recraft|sdxl|stable-diffusion|seedream|kolors|wanx|cogview|images?)(?:$|[-_.0-9])/i;

export function isLikelyImageModel(modelId: string): boolean {
  const trimmed = modelId.trim();
  if (!trimmed) return false;
  return IMAGE_MODEL_HINT_PATTERN.test(trimmed);
}

interface BuiltinModelPickerProps {
  skill: BuiltinSkillInfo;
  disabled: boolean;
  isSaving: boolean;
  onChangeModel: (
    skill: BuiltinSkillInfo,
    model: string,
  ) => Promise<void> | void;
}

const BuiltinModelPicker: React.FC<BuiltinModelPickerProps> = ({
  skill,
  disabled,
  isSaving,
  onChangeModel,
}) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [customModel, setCustomModel] = useState("");
  const [relayModels, setRelayModels] = useState<string[]>([]);
  const [loadingRelay, setLoadingRelay] = useState(false);
  const [fetchedOnce, setFetchedOnce] = useState(false);

  const loadRelayModels = useCallback(async () => {
    if (typeof oioiAccountApi?.fetchModels !== "function") {
      setFetchedOnce(true);
      return;
    }
    setLoadingRelay(true);
    try {
      const models = await oioiAccountApi.fetchModels();
      setRelayModels(models.filter(isLikelyImageModel));
    } catch {
      // 未登录或离线时保留内置预设与自定义输入
    } finally {
      setLoadingRelay(false);
      setFetchedOnce(true);
    }
  }, []);

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen) {
      setCustomModel("");
      if (!fetchedOnce) {
        void loadRelayModels();
      }
    }
  };

  const modelOptions = useMemo(() => {
    const seen = new Set<string>();
    const options: Array<{ id: string; isRelay: boolean }> = [];
    const relaySet = new Set(relayModels.map((id) => id.trim()));

    const pushUnique = (rawId: string, isRelay: boolean) => {
      const id = rawId.trim();
      if (!id || seen.has(id)) return;
      seen.add(id);
      options.push({ id, isRelay });
    };

    for (const id of relayModels) {
      pushUnique(id, true);
    }
    if (skill.model) {
      pushUnique(skill.model, relaySet.has(skill.model.trim()));
    }
    for (const preset of DEFAULT_IMAGE_MODEL_PRESETS) {
      pushUnique(preset, relaySet.has(preset));
    }
    return options;
  }, [relayModels, skill.model]);

  const trimmedCustom = customModel.trim();
  const canSubmitCustom =
    trimmedCustom.length > 0 && trimmedCustom !== skill.model && !isSaving;
  const isCustomModified =
    Boolean(skill.defaultModel) && skill.model !== skill.defaultModel;

  const handleSelectModel = async (nextModel: string) => {
    setOpen(false);
    await onChangeModel(skill, nextModel);
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid={`builtin-model-trigger-${skill.directory}`}
          aria-label={t("skillsPage.builtin.modelPickerAria", {
            name: skill.name,
            model: skill.model,
          })}
          disabled={disabled || isSaving}
          className="inline-flex h-control-sm max-w-[200px] items-center gap-1.5 rounded-control border border-border bg-subtle/60 px-2.5 text-caption font-medium text-fg-1 transition-colors hover:bg-subtle focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isSaving ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-fg-2" />
          ) : (
            <SlidersHorizontal
              className="h-3.5 w-3.5 shrink-0 text-fg-2"
              strokeWidth={1.75}
            />
          )}
          <span className="min-w-0 truncate font-mono">{skill.model}</span>
          <ChevronDown className="h-3 w-3 shrink-0 text-fg-3" strokeWidth={2} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[300px] p-0">
        <div className="flex items-center justify-between gap-2 border-b border-border bg-subtle px-3 py-2">
          <div className="min-w-0">
            <div className="text-caption font-semibold text-fg-1">
              {t("skillsPage.builtin.modelPickerTitle")}
            </div>
            <div className="truncate text-[11px] text-fg-3">
              {t("skillsPage.builtin.modelPickerHint")}
            </div>
          </div>
          <Button
            type="button"
            variant="quiet"
            size="icon-compact"
            className="h-7 w-7 shrink-0"
            aria-label={t("skillsPage.builtin.modelRefreshAria")}
            disabled={loadingRelay}
            onClick={() => void loadRelayModels()}
          >
            <RefreshCw
              className={cn("h-3.5 w-3.5", loadingRelay && "animate-spin")}
              strokeWidth={1.75}
            />
          </Button>
        </div>

        <ul
          role="listbox"
          aria-label={t("skillsPage.builtin.modelPickerTitle")}
          className="m-0 max-h-48 list-none overflow-y-auto p-1"
        >
          {modelOptions.map((option) => {
            const active = option.id === skill.model;
            return (
              <li key={option.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => void handleSelectModel(option.id)}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-control px-2.5 py-1.5 text-left text-caption transition-colors hover:bg-subtle",
                    active && "bg-subtle font-medium text-fg-1",
                  )}
                >
                  <span className="min-w-0 flex-1 truncate font-mono text-fg-1">
                    {option.id}
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    {option.isRelay && (
                      <span className="rounded-full bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                        {t("skillsPage.builtin.modelRelayBadge")}
                      </span>
                    )}
                    {active && (
                      <Check
                        className="h-3.5 w-3.5 text-fg-1"
                        strokeWidth={2.25}
                      />
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>

        <form
          className="border-t border-border p-2.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canSubmitCustom) return;
            void handleSelectModel(trimmedCustom);
          }}
        >
          <div className="flex items-center gap-1.5">
            <Input
              value={customModel}
              onChange={(event) => setCustomModel(event.target.value)}
              placeholder={t("skillsPage.builtin.modelCustomPlaceholder")}
              className="h-control-sm font-mono text-caption"
            />
            <Button
              type="submit"
              variant="neutral"
              size="compact"
              disabled={!canSubmitCustom}
            >
              {t("skillsPage.builtin.modelSave")}
            </Button>
          </div>
          {isCustomModified && (
            <div className="mt-1.5 flex justify-end">
              <button
                type="button"
                onClick={() => void handleSelectModel(skill.defaultModel)}
                className="text-[11px] text-fg-3 transition-colors hover:text-fg-1 hover:underline"
              >
                {t("skillsPage.builtin.modelReset", {
                  model: skill.defaultModel,
                })}
              </button>
            </div>
          )}
        </form>
      </PopoverContent>
    </Popover>
  );
};

interface BuiltinSkillsSectionProps {
  builtinSkills: BuiltinSkillInfo[];
  installedSkills: InstalledSkill[];
  installingId: string | null;
  savingModelId?: string | null;
  disabled: boolean;
  searchQuery: string;
  onInstall: (skill: BuiltinSkillInfo) => void;
  onChangeModel?: (
    skill: BuiltinSkillInfo,
    model: string,
  ) => Promise<void> | void;
  onLocate?: (installedId: string) => void;
}

/** 客户端内置技能区：展示内置 Skill 的安装/启用/更新状态与默认模型选择，支持一键安装到 Codex。 */
export const BuiltinSkillsSection: React.FC<BuiltinSkillsSectionProps> = ({
  builtinSkills,
  installedSkills,
  installingId,
  savingModelId = null,
  disabled,
  searchQuery,
  onInstall,
  onChangeModel,
  onLocate,
}) => {
  const { t } = useTranslation();
  const normalizedQuery = searchQuery.trim().toLocaleLowerCase();

  const visibleItems = useMemo(() => {
    if (!normalizedQuery) return builtinSkills;
    return builtinSkills.filter((item) =>
      [item.name, item.directory, item.description, item.model].some((value) =>
        value.toLocaleLowerCase().includes(normalizedQuery),
      ),
    );
  }, [builtinSkills, normalizedQuery]);

  if (visibleItems.length === 0) return null;

  return (
    <section
      data-testid="builtin-skills-section"
      aria-label={t("skillsPage.builtin.sectionTitle")}
      className="mb-3 shrink-0 overflow-hidden rounded-panel border border-border bg-surface"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border bg-subtle px-3.5 py-2">
        <span className="text-caption font-semibold text-fg-1">
          {t("skillsPage.builtin.sectionTitle")}
        </span>
        <span className="text-caption text-fg-3">
          {t("skillsPage.builtin.sectionHint")}
        </span>
      </div>
      <ul className="m-0 list-none divide-y divide-border p-0">
        {visibleItems.map((item) => {
          const matched = installedSkills.find(
            (skill) =>
              skill.id === item.id ||
              skill.directory.toLowerCase() === item.directory.toLowerCase(),
          );
          const isInstalled = Boolean(matched);
          const isEnabledInCodex = Boolean(matched?.apps.codex);
          const hasUpdate = Boolean(
            matched &&
              (matched.contentHash
                ? matched.contentHash !== item.contentHash
                : item.updateAvailable),
          );
          const isInstalling = installingId === item.id;
          const isSavingModel = savingModelId === item.id;

          return (
            <li
              key={item.id}
              data-testid={`builtin-skill-row-${item.directory}`}
              className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5"
            >
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-control border border-border bg-subtle text-fg-2">
                  <ImageIcon className="h-3.5 w-3.5" strokeWidth={1.75} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-body font-medium text-fg-1">
                      {item.name}
                    </span>
                    <span className="inline-flex h-[18px] items-center rounded-full bg-subtle px-1.5 text-badge font-medium text-fg-2">
                      {t("skillsPage.builtin.badge")}
                    </span>
                  </div>
                  {item.description && (
                    <p className="m-0 mt-0.5 line-clamp-1 text-caption text-fg-2">
                      {item.description}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {onChangeModel && (
                  <BuiltinModelPicker
                    skill={item}
                    disabled={disabled || isInstalling}
                    isSaving={isSavingModel}
                    onChangeModel={onChangeModel}
                  />
                )}
                {!isInstalled ? (
                  <Button
                    type="button"
                    variant="solid"
                    size="compact"
                    disabled={disabled || isInstalling || isSavingModel}
                    onClick={() => onInstall(item)}
                  >
                    {isInstalling ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" strokeWidth={2} />
                    )}
                    {isInstalling
                      ? t("skillsPage.builtin.installing")
                      : t("skillsPage.builtin.install")}
                  </Button>
                ) : hasUpdate ? (
                  <Button
                    type="button"
                    variant="neutral"
                    size="compact"
                    disabled={disabled || isInstalling || isSavingModel}
                    onClick={() => onInstall(item)}
                  >
                    {isInstalling ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ArrowUpCircle className="h-3.5 w-3.5" strokeWidth={2} />
                    )}
                    {isInstalling
                      ? t("skillsPage.builtin.updating")
                      : t("skillsPage.builtin.update")}
                  </Button>
                ) : !isEnabledInCodex ? (
                  <Button
                    type="button"
                    variant="neutral"
                    size="compact"
                    disabled={disabled || isInstalling || isSavingModel}
                    onClick={() => onInstall(item)}
                  >
                    {isInstalling && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    {t("skillsPage.builtin.enableCodex")}
                  </Button>
                ) : (
                  <>
                    <span className="inline-flex h-6 items-center gap-1 rounded-full bg-emerald-500/12 px-2 text-badge font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                      <Check className="h-3 w-3" strokeWidth={2.25} />
                      {t("skillsPage.builtin.enabled")}
                    </span>
                    {matched && onLocate && (
                      <Button
                        type="button"
                        variant="quiet"
                        size="compact"
                        onClick={() => onLocate(matched.id)}
                      >
                        {t("skillsPage.builtin.locate")}
                      </Button>
                    )}
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
};
