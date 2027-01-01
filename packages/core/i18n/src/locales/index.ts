import { en } from './en';
import { applyCatalog, parseCatalog, pluralCategoriesFor } from '../translation-memory';
import { localeConfig, type Language } from './config';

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
// A regional variant (nl-BE) is a module with only the words that differ, over
// the language it builds on.
//
// A language may have both (pt): the module wins, the catalog fills the rest.
const bundleLoaders = {
  nl: () => import('./nl').then((m) => m.nl),
  fr: () => import('./fr').then((m) => m.fr),
  es: () => import('./es').then((m) => m.es),
  pt: () => import('./pt').then((m) => m.pt),
  'nl-BE': () => Promise.all([import('./nl'), import('./nl-BE')]).then(([base, own]) => withEnglishFallback(own.nlBE, base.nl)),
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

export {
  baseLanguage,
  defaultLanguage,
  handKeptLanguages,
  interfaceLanguages,
  interfacePickerLanguages,
  languageNames,
  languages,
  localeConfig,
  pickerLanguages,
  regionalVariants,
  resolveLanguage,
  stableLanguages,
  type BaseLanguage,
  type Language,
} from './config';

export type Translations = typeof en;

/**
 * The languages a translation memory fills (`catalogLoaders`). One with
 * modules too (pt) keeps only part of its text there on purpose, so key
 * parity with English applies only to the languages not listed here.
 */
export const memoryLanguages = Object.keys(catalogLoaders) as Language[];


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
