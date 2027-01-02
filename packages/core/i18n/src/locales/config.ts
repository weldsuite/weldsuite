/**
 * The languages WeldSuite speaks, without any of their text: what a picker,
 * language detection or an app that keeps its own strings (the portals, the
 * helpdesk widget) needs, at no bundle cost. `@weldsuite/i18n/locales`
 * re-exports all of it next to the loaders and the English bundle.
 */

/**
 * The languages WeldSuite is available in, in the order the pickers list them
 * (English first, then by English name). `name` is the language in its own
 * words, what a picker shows. `intlLocale` is the BCP 47 tag `Intl` formats
 * numbers, dates and plurals with: ICU has no Latin, so Latin formats like
 * Italian. Norwegian is Bokmål (`no`, formatted as `nb-NO`), Serbian is
 * Cyrillic, Montenegrin and Bosnian are Latin, Portuguese is Brazilian
 * (WeldBooks Brasil), Sámi is Northern Sámi, Romansh is Rumantsch Grischun.
 *
 * `experimental` keeps a language out of the pickers and out of automatic
 * detection (browser and header languages) until its translation memory is
 * complete: all 40 are registered and load, but a memory that has only part of
 * the English text would show English on the rest. Turn it off when
 * `pnpm i18n:translate status` shows the language complete.
 */
export const localeConfig = {
  en: { name: 'English', englishName: 'English', intlLocale: 'en-US', experimental: false },
  sq: { name: 'Shqip', englishName: 'Albanian', intlLocale: 'sq-AL', experimental: false },
  be: { name: 'Беларуская', englishName: 'Belarusian', intlLocale: 'be-BY', experimental: false },
  bs: { name: 'Bosanski', englishName: 'Bosnian', intlLocale: 'bs-BA', experimental: false },
  bg: { name: 'Български', englishName: 'Bulgarian', intlLocale: 'bg-BG', experimental: false },
  ca: { name: 'Català', englishName: 'Catalan', intlLocale: 'ca-ES', experimental: false },
  hr: { name: 'Hrvatski', englishName: 'Croatian', intlLocale: 'hr-HR', experimental: false },
  cs: { name: 'Čeština', englishName: 'Czech', intlLocale: 'cs-CZ', experimental: false },
  da: { name: 'Dansk', englishName: 'Danish', intlLocale: 'da-DK', experimental: false },
  nl: { name: 'Nederlands', englishName: 'Dutch', intlLocale: 'nl-NL', experimental: false },
  'nl-BE': { name: 'Nederlands (België)', englishName: 'Dutch (Belgium)', intlLocale: 'nl-BE', experimental: false },
  et: { name: 'Eesti', englishName: 'Estonian', intlLocale: 'et-EE', experimental: false },
  fi: { name: 'Suomi', englishName: 'Finnish', intlLocale: 'fi-FI', experimental: false },
  fr: { name: 'Français', englishName: 'French', intlLocale: 'fr-FR', experimental: false },
  de: { name: 'Deutsch', englishName: 'German', intlLocale: 'de-DE', experimental: false },
  el: { name: 'Ελληνικά', englishName: 'Greek', intlLocale: 'el-GR', experimental: false },
  hu: { name: 'Magyar', englishName: 'Hungarian', intlLocale: 'hu-HU', experimental: false },
  is: { name: 'Íslenska', englishName: 'Icelandic', intlLocale: 'is-IS', experimental: false },
  ga: { name: 'Gaeilge', englishName: 'Irish', intlLocale: 'ga-IE', experimental: false },
  it: { name: 'Italiano', englishName: 'Italian', intlLocale: 'it-IT', experimental: false },
  la: { name: 'Latina', englishName: 'Latin', intlLocale: 'it-IT', experimental: false },
  lv: { name: 'Latviešu', englishName: 'Latvian', intlLocale: 'lv-LV', experimental: false },
  lt: { name: 'Lietuvių', englishName: 'Lithuanian', intlLocale: 'lt-LT', experimental: false },
  lb: { name: 'Lëtzebuergesch', englishName: 'Luxembourgish', intlLocale: 'lb-LU', experimental: false },
  mk: { name: 'Македонски', englishName: 'Macedonian', intlLocale: 'mk-MK', experimental: false },
  mt: { name: 'Malti', englishName: 'Maltese', intlLocale: 'mt-MT', experimental: false },
  cnr: { name: 'Crnogorski', englishName: 'Montenegrin', intlLocale: 'cnr-ME', experimental: false },
  no: { name: 'Norsk', englishName: 'Norwegian', intlLocale: 'nb-NO', experimental: false },
  pl: { name: 'Polski', englishName: 'Polish', intlLocale: 'pl-PL', experimental: false },
  pt: { name: 'Português (Brasil)', englishName: 'Portuguese', intlLocale: 'pt-BR', experimental: false },
  ro: { name: 'Română', englishName: 'Romanian', intlLocale: 'ro-RO', experimental: false },
  rm: { name: 'Rumantsch', englishName: 'Romansh', intlLocale: 'rm-CH', experimental: false },
  ru: { name: 'Русский', englishName: 'Russian', intlLocale: 'ru-RU', experimental: false },
  se: { name: 'Davvisámegiella', englishName: 'Sámi', intlLocale: 'se-NO', experimental: false },
  sr: { name: 'Српски', englishName: 'Serbian', intlLocale: 'sr-Cyrl-RS', experimental: false },
  sk: { name: 'Slovenčina', englishName: 'Slovak', intlLocale: 'sk-SK', experimental: false },
  sl: { name: 'Slovenščina', englishName: 'Slovene', intlLocale: 'sl-SI', experimental: false },
  es: { name: 'Español', englishName: 'Spanish', intlLocale: 'es-ES', experimental: false },
  sv: { name: 'Svenska', englishName: 'Swedish', intlLocale: 'sv-SE', experimental: false },
  tr: { name: 'Türkçe', englishName: 'Turkish', intlLocale: 'tr-TR', experimental: false },
  uk: { name: 'Українська', englishName: 'Ukrainian', intlLocale: 'uk-UA', experimental: false },
} as const satisfies Record<string, {
  name: string;
  englishName: string;
  intlLocale: string;
  experimental: boolean;
}>;

export type Language = keyof typeof localeConfig;

/**
 * Regional variants and the language each one builds on. A variant has only the
 * words that differ (`locales/<variant>/`) and takes the rest from its base.
 * It is a choice in the apps that load `@weldsuite/i18n` whole; whatever keeps
 * its own strings (the portals, the helpdesk widget, the server, the emails, the
 * native apps) knows the base language only, and `resolveLanguage` gives it that.
 */
export const regionalVariants = { 'nl-BE': 'nl' } as const satisfies Partial<Record<Language, Language>>;

/** A language that is not a regional variant: what an app that keeps its own strings has text for. */
export type BaseLanguage = Exclude<Language, keyof typeof regionalVariants>;

/** The language a regional variant builds on (`nl` for `nl-BE`); any other language itself. */
export function baseLanguage(language: Language): BaseLanguage {
  return language in regionalVariants
    ? regionalVariants[language as keyof typeof regionalVariants]
    : (language as BaseLanguage);
}

export const defaultLanguage: Language = 'en';

/** Every language and regional variant a user of the apps can have. */
export const interfaceLanguages = Object.keys(localeConfig) as Language[];

/** The languages without their regional variants. */
export const languages = interfaceLanguages.filter(
  (language): language is BaseLanguage => !Object.hasOwn(regionalVariants, language),
);

export const languageNames = Object.fromEntries(
  Object.entries(localeConfig).map(([k, v]) => [k, v.name])
) as Record<Language, string>;

/**
 * Languages safe to surface in user-facing locale pickers. Experimental
 * languages (incomplete translations) are filtered out so end users don't see
 * a half-English UI by accident.
 */
export const stableLanguages = languages.filter(
  l => !localeConfig[l].experimental
) as Language[];

/**
 * The stable languages in the order a picker lists them: English first, the
 * rest by English name, so a Bulgarian or Greek name sits where its Latin
 * spelling would.
 */
export const pickerLanguages: Language[] = [...stableLanguages].sort(byPickerOrder);

/** `pickerLanguages` with the regional variants, for the language of the app itself. */
export const interfacePickerLanguages: Language[] = interfaceLanguages
  .filter((l) => !localeConfig[l].experimental)
  .sort(byPickerOrder);

function byPickerOrder(a: Language, b: Language): number {
  if (a === defaultLanguage) return -1;
  if (b === defaultLanguage) return 1;
  return localeConfig[a].englishName.localeCompare(localeConfig[b].englishName, 'en');
}

/**
 * Normalises a language tag from outside (`nb-NO`, `no_NO`, `SR-Latn`, a
 * browser's `navigator.language`) to a supported language, or `undefined`.
 * The base language decides: Norwegian Bokmål and Nynorsk are `no`, a
 * Serbian script variant is `sr`. `stableOnly` (what automatic detection
 * asks for) skips a language that is still experimental. `regional` (for an app
 * that offers `interfaceLanguages`) keeps a variant WeldSuite has: `nl-BE` is
 * then `nl-BE` instead of `nl`.
 */
export function resolveLanguage(tag: string | null | undefined, options: { stableOnly?: boolean; regional: true }): Language | undefined;
export function resolveLanguage(tag: string | null | undefined, options?: { stableOnly?: boolean; regional?: false }): BaseLanguage | undefined;
export function resolveLanguage(
  tag: string | null | undefined,
  { stableOnly = false, regional = false }: { stableOnly?: boolean; regional?: boolean } = {},
): Language | undefined {
  if (!tag) return undefined;
  if (regional) {
    const wanted = tag.trim().replaceAll('_', '-').toLowerCase();
    const variant = interfaceLanguages.find((l) => l.toLowerCase() === wanted && baseLanguage(l) !== l);
    if (variant && !(stableOnly && localeConfig[variant].experimental)) return variant;
  }
  const base = tag.trim().split(/[-_]/)[0]?.toLowerCase();
  if (!base) return undefined;
  const alias: Record<string, BaseLanguage> = { nb: 'no', nn: 'no', sh: 'sr', mo: 'ro' };
  const code = alias[base] ?? base;
  if (!(languages as readonly string[]).includes(code)) return undefined;
  return stableOnly && localeConfig[code as Language].experimental ? undefined : (code as Language);
}

/**
 * The languages whose web text is a hand-kept TypeScript module per namespace
 * (`locales/<locale>/<namespace>.ts`, edited next to English). Every other
 * language reads its web text from its translation memory; an app that keeps
 * its own strings (a portal, the helpdesk widget) loads those from the
 * `<locale>.json` files `pnpm i18n:translate write` writes for it.
 */
export const handKeptLanguages: readonly Language[] = ['en', 'nl', 'es', 'fr'];
