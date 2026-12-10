/**
 * The page's language, and what its text needs. The portal speaks every
 * language WeldSuite does (`languages` in @weldsuite/i18n/locales/config).
 * The text is `payPortal` in @weldsuite/i18n: English, Dutch, Spanish and
 * French are hand-kept modules there; the other languages are
 * lib/locales/<locale>.json, written from the translation memory by
 * `pnpm i18n:translate write` (never edit them by hand). A string the memory
 * has not translated yet reads in English.
 *
 * The server picks the language and sends that one dictionary with the page
 * (lib/server/dictionaries.ts), so the page hydrates with the text it was
 * rendered in, and the browser downloads no other language. The language is
 * the document's `locale` (the sender's choice for this customer) when
 * WeldSuite speaks it; before that, and for a link that does not work, the
 * first language of the browser's Accept-Language that WeldSuite speaks;
 * else English.
 *
 * The text is plain data: a value is filled in with `fill` (`{name}`
 * placeholders). Dutch uses the informal "je" and Spanish "tú", as the other
 * portals do; French uses "vous".
 */

import { languages, localeConfig, resolveLanguage, type Language } from '@weldsuite/i18n/locales/config'
import { payPortal as en } from '@weldsuite/i18n/locales/en/pay-portal'

/** Every text of the portal, in one language. */
export type Dictionary = typeof en

export type Locale = Language

export const DEFAULT_LOCALE: Locale = 'en'

/** What a page is written in: its language and that language's text. */
export interface PageText {
  locale: Locale
  t: Dictionary
}

/** English, for a page whose loader sent no text (it failed before the server answered). */
export const FALLBACK_TEXT: PageText = { locale: DEFAULT_LOCALE, t: en }

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (languages as readonly string[]).includes(value)
}

/**
 * The portal language for a language tag (`nl-BE` is `nl`, `nb-NO` is `no`), or
 * null when WeldSuite does not speak it. A language that is still experimental
 * (see `localeConfig`) has no text file yet, so it does not count.
 */
export function matchLocale(tag: string | null | undefined): Locale | null {
  return resolveLanguage(tag, { stableOnly: true }) ?? null
}

/** The first language in an `Accept-Language` header that WeldSuite speaks, else null. */
export function localeFromAcceptLanguage(header: string | null | undefined): Locale | null {
  if (!header) return null
  for (const part of header.split(',')) {
    const locale = matchLocale(part.split(';')[0])
    if (locale) return locale
  }
  return null
}

/** The document's language wins when WeldSuite speaks it; else the browser's, else English. */
export function chooseLocale(documentLocale: string | null | undefined, acceptLanguage: string | null | undefined): Locale {
  return matchLocale(documentLocale) ?? localeFromAcceptLanguage(acceptLanguage) ?? DEFAULT_LOCALE
}

/** The page text a route's loader data carries (the root's, or a document's), or null. */
export function pageTextOf(data: unknown): PageText | null {
  if (typeof data !== 'object' || data === null || !('locale' in data) || !('t' in data)) return null
  if (!isLocale(data.locale) || typeof data.t !== 'object' || data.t === null) return null
  return { locale: data.locale, t: data.t as Dictionary }
}

/**
 * The BCP 47 locale that numbers, amounts and dates are written in for a
 * portal language. English is British (`15 November 2026`), as it always was
 * here; the others are WeldSuite's own (`localeConfig`).
 */
export function intlLocale(locale: Locale): string {
  return locale === 'en' ? 'en-GB' : localeConfig[locale].intlLocale
}

/** `{name}` placeholders replaced by values; an unknown placeholder stays as written. */
export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (Object.hasOwn(values, key) ? (values[key] ?? match) : match))
}
