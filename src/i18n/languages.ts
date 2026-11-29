/**
 * 界面语言的唯一来源：设置页下拉的顺序和文案、语言码校验、系统区域识别、
 * 日期数字用的 locale 都从这里取。后端（settings.rs 的 LANGUAGES、
 * tray.rs 的 map_locale_to_tray_language）和这里由
 * tests/config/languages.test.ts 比对 tests/config/languages.json。
 */
export const LANGUAGES = [
  { id: "zh", labelKey: "settings.languageOptionChinese", locale: "zh-CN" },
  { id: "en", labelKey: "settings.languageOptionEnglish", locale: "en-US" },
] as const;

export type Language = (typeof LANGUAGES)[number]["id"];

export const DEFAULT_LANGUAGE: Language = "zh";

export const isLanguage = (value: unknown): value is Language =>
  LANGUAGES.some((language) => language.id === value);

/** 小写、下划线换成连字符后的语言标签。 */
export const normalizeLanguageTag = (tag: string): string =>
  tag.toLowerCase().replace(/_/g, "-");

/** 繁体中文的区域标签（zh-TW / zh-HK / zh-MO / zh-Hant 及其子标签），参数须已小写。 */
export function isTraditionalChineseTag(tag: string): boolean {
  return ["zh-tw", "zh-hk", "zh-mo", "zh-hant"].some(
    (prefix) => tag === prefix || tag.startsWith(`${prefix}-`),
  );
}

/**
 * 系统区域对应的界面语言。只保留 zh / en：中文（含繁中）用 zh，英文用 en，
 * 其余语言用 en。区域为空时用默认的 zh。
 */
export function languageFromLocale(locale: string): Language {
  const tag = locale.toLowerCase();
  if (!tag) return DEFAULT_LANGUAGE;
  if (tag === "zh" || tag.startsWith("zh-")) return "zh";
  if (tag === "en" || tag.startsWith("en-")) return "en";
  return "en";
}
