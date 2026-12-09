import React, { useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowUpCircle,
  Check,
  Download,
  Image as ImageIcon,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { BuiltinSkillInfo, InstalledSkill } from "@/hooks/useSkills";

interface BuiltinSkillsSectionProps {
  builtinSkills: BuiltinSkillInfo[];
  installedSkills: InstalledSkill[];
  installingId: string | null;
  disabled: boolean;
  searchQuery: string;
  onInstall: (skill: BuiltinSkillInfo) => void;
  onLocate?: (installedId: string) => void;
}

/** 客户端内置技能区：展示内置 Skill 的安装/启用/更新状态，支持一键安装到 Codex。 */
export const BuiltinSkillsSection: React.FC<BuiltinSkillsSectionProps> = ({
  builtinSkills,
  installedSkills,
  installingId,
  disabled,
  searchQuery,
  onInstall,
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

          return (
            <li
              key={item.id}
              data-testid={`builtin-skill-row-${item.directory}`}
              className="flex items-center justify-between gap-3 px-3.5 py-2.5"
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
                    {item.model && (
                      <code className="inline-flex h-[18px] items-center rounded-[5px] border border-border bg-subtle/60 px-1.5 font-mono text-badge text-fg-3">
                        {item.model}
                      </code>
                    )}
                  </div>
                  {item.description && (
                    <p className="m-0 mt-0.5 line-clamp-1 text-caption text-fg-2">
                      {item.description}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {!isInstalled ? (
                  <Button
                    type="button"
                    variant="solid"
                    size="compact"
                    disabled={disabled || isInstalling}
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
                    disabled={disabled || isInstalling}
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
                    disabled={disabled || isInstalling}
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
