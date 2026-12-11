/**
 * Signer-facing copy in every language WeldSuite speaks (`localeConfig` in
 * @weldsuite/i18n). English, Dutch, Spanish and French are the hand-kept
 * `signPortal` modules of @weldsuite/i18n. The other languages are
 * `lib/locales/<locale>.json`, written from their translation memories by
 * `pnpm i18n:translate write`: never edit those by hand. Only the language in
 * use is loaded, on the server and in the browser.
 *
 * The language is the recipient's locale (set by the sender) once the envelope
 * is loaded; before that the browser's Accept-Language decides. The signer can
 * switch at any time. A language the portal has no text for falls back to
 * English.
 *
 * The dictionaries are plain data. A value goes into a `{name}` template with
 * `fill`; a count picks its plural form by the language's rules with `plural`.
 *
 * Dutch uses the informal "je" and Spanish "tú"; French uses "vous".
 */
import { localeConfig, pickerLanguages, resolveLanguage, type Language } from '@weldsuite/i18n/locales/config';
import { signPortal as en } from '@weldsuite/i18n/locales/en/sign-portal';

export type Dictionary = typeof en;
export type Locale = Language;

export const DEFAULT_LOCALE: Locale = 'en';

/** The English dictionary: always loaded, and what any other language falls back to. */
export const english: Dictionary = en;

type Loader = () => Promise<Dictionary>;

/** The hand-kept languages other than English, each its own chunk. */
const handKept: Partial<Record<Locale, Loader>> = {
  nl: () => import('@weldsuite/i18n/locales/nl/sign-portal').then((m) => m.signPortal),
  es: () => import('@weldsuite/i18n/locales/es/sign-portal').then((m) => m.signPortal),
  fr: () => import('@weldsuite/i18n/locales/fr/sign-portal').then((m) => m.signPortal),
};

/**
 * The generated files, each its own chunk. A plural group in them has the
 * language's own categories (Polish `one`, `few`, `many`, `other`), which
 * `plural` reads, so they fit `Dictionary` as English's do.
 */
const generated = import.meta.glob<Dictionary>('./locales/*.json', { import: 'default' });

function loaderFor(locale: Locale): Loader | undefined {
  if (locale === DEFAULT_LOCALE) return () => Promise.resolve(en);
  return handKept[locale] ?? generated[`./locales/${locale}.json`];
}

/** Every language the portal speaks, in the order of the language switch. */
export const LOCALES: readonly Locale[] = pickerLanguages.filter((locale) => loaderFor(locale) !== undefined);

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/** The portal language for a language tag (`nl-BE` is `nl`, `nb-NO` is `no`), or null when the portal does not speak it. */
export function matchLocale(tag: string | null | undefined): Locale | null {
  const language = resolveLanguage(tag, { stableOnly: true });
  return isLocale(language) ? language : null;
}

/** The recipient's language when the portal speaks it, else English. */
export function localeOrDefault(tag: string | null | undefined): Locale {
  return matchLocale(tag) ?? DEFAULT_LOCALE;
}

/** First supported locale in an `Accept-Language` header, else the default. */
export function localeFromAcceptLanguage(header: string | null | undefined): Locale {
  if (!header) return DEFAULT_LOCALE;
  for (const part of header.split(',')) {
    const locale = matchLocale(part.split(';')[0]);
    if (locale) return locale;
  }
  return DEFAULT_LOCALE;
}

/** The language's own name, as the language switch lists it. */
export function languageName(locale: Locale): string {
  return localeConfig[locale].name;
}

/** The BCP 47 tag dates, numbers and plurals use. English stays British (day before month), as it always was here. */
export function intlLocale(locale: Locale): string {
  return locale === DEFAULT_LOCALE ? 'en-GB' : localeConfig[locale].intlLocale;
}

const loaded = new Map<Locale, Dictionary>([[DEFAULT_LOCALE, en]]);
const loading = new Map<Locale, Promise<Dictionary>>();

/** A language's dictionary when it is loaded already, so it can show at once. */
export function loadedDictionary(locale: Locale): Dictionary | undefined {
  return loaded.get(locale);
}

/** Keeps a dictionary that arrived another way (the server sent it with the page), so it is not loaded again. */
export function keepDictionary(locale: Locale, dictionary: Dictionary): void {
  if (!loaded.has(locale)) loaded.set(locale, dictionary);
}

/**
 * Loads a language's dictionary, once. A language the portal has no text for
 * is English. A failed load (the network, in the browser) rejects and is tried
 * again next time.
 */
export function loadDictionary(locale: Locale): Promise<Dictionary> {
  const ready = loaded.get(locale);
  if (ready) return Promise.resolve(ready);
  const load = loaderFor(locale);
  if (!load) return Promise.resolve(en);
  let pending = loading.get(locale);
  if (!pending) {
    pending = load()
      .then((dictionary) => {
        loaded.set(locale, dictionary);
        return dictionary;
      })
      .finally(() => loading.delete(locale));
    loading.set(locale, pending);
  }
  return pending;
}

/** `template` with every `{name}` replaced by its value. A name without a value stays as it is. */
export function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : match));
}

/** A plural group: one text per plural category the language uses, `other` always there. Every form has `{count}`. */
export type PluralForms = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };

/** The form of `forms` that `count` takes in the language (CLDR rules), with `{count}` filled in. */
export function plural(forms: PluralForms, count: number, locale: Locale): string {
  const tag = intlLocale(locale);
  const category = new Intl.PluralRules(tag).select(count);
  return fill(forms[category] ?? forms.other, { count: new Intl.NumberFormat(tag).format(count) });
}
