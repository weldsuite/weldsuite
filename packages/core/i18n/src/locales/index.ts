import { en } from './en';
import { applyCatalog, parseCatalog, pluralCategoriesFor } from '../translation-memory';

// Default locale (en) is eagerly imported: it's always the fallback for
// `getTranslations()` calls that fire before a non-default locale has
// finished loading. Every other language is lazy-loaded by the provider so
// consumers don't pay its bundle weight unless the user actually picks it.
//
// Two kinds of language (see `translation-memory.ts`):
//
// - `bundleLoaders`: a TypeScript module per namespace, edited next to English
//   (nl, es, fr; pt partially).
// - `catalogLoaders`: a translation memory, one entry per distinct English
//   string (every other language). `pnpm i18n:translate` fills them.
//
// A language may have both (pt): the module wins, the catalog fills the rest.
const bundleLoaders = {
  nl: () => import('./nl').then((m) => m.nl),
  fr: () => import('./fr').then((m) => m.fr),
  es: () => import('./es').then((m) => m.es),
  pt: () => import('./pt').then((m) => m.pt),
} as const;

type CatalogModule = { default: string };

const catalogLoaders = {
  sq: () => import('../catalogs/sq'),
  be: () => import('../catalogs/be'),
  bs: () => import('../catalogs/bs'),
  bg: () => import('../catalogs/bg'),
  ca: () => import('../catalogs/ca'),
  hr: () => import('../catalogs/hr'),
  cs: () => import('../catalogs/cs'),
  da: () => import('../catalogs/da'),
  et: () => import('../catalogs/et'),
  fi: () => import('../catalogs/fi'),
  de: () => import('../catalogs/de'),
  el: () => import('../catalogs/el'),
  hu: () => import('../catalogs/hu'),
  is: () => import('../catalogs/is'),
  ga: () => import('../catalogs/ga'),
  it: () => import('../catalogs/it'),
  la: () => import('../catalogs/la'),
  lv: () => import('../catalogs/lv'),
  lt: () => import('../catalogs/lt'),
  lb: () => import('../catalogs/lb'),
  mk: () => import('../catalogs/mk'),
  mt: () => import('../catalogs/mt'),
  cnr: () => import('../catalogs/cnr'),
  no: () => import('../catalogs/no'),
  pl: () => import('../catalogs/pl'),
  pt: () => import('../catalogs/pt'),
  ro: () => import('../catalogs/ro'),
  rm: () => import('../catalogs/rm'),
  ru: () => import('../catalogs/ru'),
  se: () => import('../catalogs/se'),
  sr: () => import('../catalogs/sr'),
  sk: () => import('../catalogs/sk'),
  sl: () => import('../catalogs/sl'),
  sv: () => import('../catalogs/sv'),
  tr: () => import('../catalogs/tr'),
  uk: () => import('../catalogs/uk'),
} as const satisfies Record<string, () => Promise<CatalogModule>>;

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
export type Translations = typeof en;

export const defaultLanguage: Language = 'en';
export const languages = Object.keys(localeConfig) as Language[];

/**
 * The languages a translation memory fills (`catalogLoaders`). One with
 * modules too (pt) keeps only part of its text there on purpose, so key
 * parity with English applies only to the languages not listed here.
 */
export const memoryLanguages = Object.keys(catalogLoaders) as Language[];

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
export const pickerLanguages: Language[] = [...stableLanguages].sort((a, b) => {
  if (a === defaultLanguage) return -1;
  if (b === defaultLanguage) return 1;
  return localeConfig[a].englishName.localeCompare(localeConfig[b].englishName, 'en');
});

/**
 * Normalises a language tag from outside (`nb-NO`, `no_NO`, `SR-Latn`, a
 * browser's `navigator.language`) to a supported language, or `undefined`.
 * The base language decides: Norwegian Bokmål and Nynorsk are `no`, a
 * Serbian script variant is `sr`. `stableOnly` (what automatic detection
 * asks for) skips a language that is still experimental.
 */
export function resolveLanguage(
  tag: string | null | undefined,
  { stableOnly = false }: { stableOnly?: boolean } = {},
): Language | undefined {
  if (!tag) return undefined;
  const base = tag.trim().split(/[-_]/)[0]?.toLowerCase();
  if (!base) return undefined;
  const alias: Record<string, Language> = { nb: 'no', nn: 'no', sh: 'sr', mo: 'ro' };
  const code = alias[base] ?? base;
  if (!(languages as readonly string[]).includes(code)) return undefined;
  return stableOnly && localeConfig[code as Language].experimental ? undefined : (code as Language);
}

// ─────────────────────────────────────────────────────────────────────────
// Translation loader: keeps the current-locale bundle in a module-level
// cache so the synchronous `getTranslations()` API and the React provider
// can both read from the same source after the active locale has loaded.
// ─────────────────────────────────────────────────────────────────────────

const loadedTranslations: Partial<Record<Language, Translations>> = { en };

type Tree = { [key: string]: unknown };

function isTree(value: unknown): value is Tree {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A locale bundle with every key it lacks taken from English (or from `base`,
 * a catalog's translation of English). nl, fr and es are complete; pt is
 * partial, and a namespace missing from it would otherwise be undefined at
 * runtime.
 */
export function withEnglishFallback(bundle: unknown, base: unknown = en): unknown {
  if (!isTree(base)) return bundle === undefined ? base : bundle;
  if (!isTree(bundle)) return base;
  const merged: Tree = { ...base };
  for (const [key, value] of Object.entries(bundle)) {
    merged[key] = key in base ? withEnglishFallback(value, base[key]) : value;
  }
  return merged;
}
const inflightLoads: Partial<Record<Language, Promise<Translations>>> = {};

/**
 * Synchronously read the translations bundle for a locale. Returns the
 * default (`en`) bundle if the requested locale hasn't finished loading
 * yet — call `loadLocale()` first to ensure the right one is present.
 */
export function getLoadedTranslations(locale: Language): Translations {
  return loadedTranslations[locale] ?? en;
}

/**
 * Whether the given locale's translations are already in memory.
 */
export function isLocaleLoaded(locale: Language): boolean {
  return loadedTranslations[locale] !== undefined;
}

const localeDependencies: Array<(locale: Language) => Promise<unknown>> = [];

/**
 * Registers something a language needs besides its strings (the platform's
 * date library data): `loadLocale` waits for it, so a language switch
 * re-renders once, with words and dates in the same language. Register at app
 * start, before the first `loadLocale`.
 */
export function registerLocaleDependency(load: (locale: Language) => Promise<unknown>): void {
  localeDependencies.push(load);
}

/** English with the language's catalog applied, when it has one. */
async function translatedBase(locale: Language): Promise<Translations> {
  const loader = (catalogLoaders as Partial<Record<Language, () => Promise<CatalogModule>>>)[locale];
  if (!loader) return en;
  const catalog = parseCatalog((await loader()).default);
  return applyCatalog(en, catalog, pluralCategoriesFor(localeConfig[locale].intlLocale));
}

/**
 * Load (and cache) a locale's translations. Resolves to the bundle once
 * available. Safe to call repeatedly — concurrent callers share the same
 * in-flight promise.
 */
export function loadLocale(locale: Language): Promise<Translations> {
  if (loadedTranslations[locale]) return Promise.resolve(loadedTranslations[locale] as Translations);
  if (inflightLoads[locale] !== undefined) return inflightLoads[locale] as Promise<Translations>;

  const bundleLoader = (bundleLoaders as Partial<Record<Language, () => Promise<unknown>>>)[locale];
  // A dependency that fails (a stale chunk for a date library) must not fail the language itself.
  const dependencies = Promise.all(localeDependencies.map((load) => load(locale).catch(() => undefined)));
  const promise = Promise.all([bundleLoader ? bundleLoader() : undefined, translatedBase(locale), dependencies]).then(
    ([bundle, base]) => {
      const complete = (bundle === undefined ? base : withEnglishFallback(bundle, base)) as Translations;
      loadedTranslations[locale] = complete;
      delete inflightLoads[locale];
      return complete;
    },
    (error: unknown) => {
      delete inflightLoads[locale];
      throw error;
    },
  );
  inflightLoads[locale] = promise;
  return promise;
}
