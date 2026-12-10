/**
 * For the apps that do not load the catalogs (the portals): their dictionaries
 * and the language of a request.
 *
 * An app keeps English, Dutch, Spanish and French as hand-kept modules of this
 * package; every other language is a `<locale>.json` file of its own, written
 * from the translation memory by `pnpm i18n:translate write`.
 */
import { resolveLanguage, type Language } from './locales/config';

/** The cookie a language choice is kept in, as the cookie adapter (`./adapters/cookie`) names it. */
export const LOCALE_COOKIE = 'locale';

/** Is there a dictionary for this language? */
export type LocaleCheck = (locale: Language) => boolean;

export interface PortalDictionaries<T> {
  /** Is there a dictionary for this language? */
  has: LocaleCheck;
  /** The dictionary of a language; English when there is none. A file is read the first time it is asked for. */
  get: (locale: Language) => Promise<T>;
}

/**
 * An app's dictionaries: the hand-kept modules, and the generated files as the
 * app's `import.meta.glob('./locales/*.json', { import: 'default' })` gives
 * them (a path to its loader). A file whose name is not a language code is
 * left out.
 */
export function portalDictionaries<T>(
  handKept: { en: T } & Partial<Record<Language, T>>,
  files: Record<string, () => Promise<T>>,
): PortalDictionaries<T> {
  const memories = new Map<Language, () => Promise<T>>();
  for (const [file, load] of Object.entries(files)) {
    const name = file.slice(file.lastIndexOf('/') + 1).replace(/\.json$/, '');
    const locale = resolveLanguage(name);
    if (locale === name) memories.set(locale, load);
  }
  return {
    has: (locale) => handKept[locale] !== undefined || memories.has(locale),
    get: async (locale) => {
      const kept = handKept[locale];
      if (kept) return kept;
      const load = memories.get(locale);
      return load ? load() : handKept.en;
    },
  };
}

/**
 * The language for a tag (`de-AT` is `de`, `nb-NO` is `no`) when there is a
 * dictionary for it. `stableOnly` is for what a browser sends: a language still
 * marked experimental is not picked by detection.
 */
function matchTag(tag: string | null | undefined, has: LocaleCheck, stableOnly = false): Language | undefined {
  const locale = resolveLanguage(tag, { stableOnly });
  return locale && has(locale) ? locale : undefined;
}

function cookieLocale(cookieHeader: string | null | undefined, has: LocaleCheck): Language | undefined {
  for (const part of cookieHeader?.split(';') ?? []) {
    const [key, ...value] = part.trim().split('=');
    if (key !== LOCALE_COOKIE) continue;
    try {
      return matchTag(decodeURIComponent(value.join('=')), has);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function acceptedLocale(header: string | null | undefined, has: LocaleCheck): Language | undefined {
  for (const part of header?.split(',') ?? []) {
    const locale = matchTag(part.split(';')[0], has, true);
    if (locale) return locale;
  }
  return undefined;
}

/**
 * The language of a request among those `has` accepts: the page's own (a
 * form's language, say) when given, the `locale` cookie, Accept-Language, and
 * English.
 */
export function requestLocale(
  has: LocaleCheck,
  request: { preferred?: string | null; cookieHeader?: string | null; acceptLanguage?: string | null },
): Language {
  return (
    matchTag(request.preferred, has) ??
    cookieLocale(request.cookieHeader, has) ??
    acceptedLocale(request.acceptLanguage, has) ??
    'en'
  );
}
