/**
 * Chrome's native i18n. The browser picks `_locales/<lang>/messages.json`
 * (emitted from every file in src/locales at build time); the bundled English
 * copy is the fallback for code running outside an extension, which is the
 * unit tests. English and Dutch are kept by hand; the other languages
 * WeldSuite speaks are written from the translation memory by
 * `pnpm i18n:translate write` (never edit those by hand). Chrome uses the
 * ones it has a locale for and skips the rest.
 */

import en from '../locales/en.json';

export type MessageKey = keyof typeof en;

/** A counted message: its forms are `<base>_one`, `<base>_other` (and `_few`, `_many`, … where a language has them). */
export type PluralKey = { [K in MessageKey]: K extends `${infer Base}_other` ? Base : never }[MessageKey];

function fallback(key: MessageKey, substitutions: string[]): string {
  return en[key].message.replace(
    /\$(\d)/g,
    (_match, index: string) => substitutions[Number(index) - 1] ?? '',
  );
}

function native(key: string, substitutions: string[]): string {
  return typeof chrome !== 'undefined' && chrome.i18n ? chrome.i18n.getMessage(key, substitutions) : '';
}

export function t(key: MessageKey, ...substitutions: Array<string | number>): string {
  const values = substitutions.map(String);
  return native(key, values) || fallback(key, values);
}

/**
 * A message with a count in it, in the plural form the text's language uses
 * for `count` (Intl's plural rules); `_other` when the language file has no
 * message for that form.
 */
export function tPlural(base: PluralKey, count: number, ...substitutions: Array<string | number>): string {
  const values = [count, ...substitutions].map(String);
  const form = new Intl.PluralRules(textLanguage()).select(count);
  const translated = native(`${base}_${form}`, values) || native(`${base}_other`, values);
  if (translated) return translated;
  const key = `${base}_${form}`;
  return fallback(key in en ? (key as MessageKey) : `${base}_other`, values);
}

/**
 * The language the extension's words are in: the `language` message of the
 * locale file Chrome picked (English when the browser's language has none), so
 * a date, time or plural never reads in another language than the text around
 * it.
 */
export function textLanguage(): string {
  return t('language');
}
