/**
 * The portal's language matching and the small text helpers around its
 * strings. It speaks every language WeldSuite does (`languages` in
 * @weldsuite/i18n/locales/config). The strings of English, Dutch, Spanish and
 * French are `presentPortal` in @weldsuite/i18n; the other languages are the
 * files in lib/locales, from the translation memory. The server picks the
 * language and sends that one dictionary with the page (lib/page-data.ts), so
 * the browser never loads the others. Which dictionaries exist is decided by
 * lib/server/dictionaries.ts alone.
 *
 * Which language: the `locale` cookie (the convention of @weldsuite/i18n's
 * cookie adapter), then Accept-Language, then English. A tag matches on its
 * language (`de-AT` is `de`, `nb-NO` is `no`), and a language without a
 * dictionary is skipped.
 */
import type { presentPortal } from '@weldsuite/i18n/locales/en/present-portal'
import { localeConfig, resolveLanguage, type Language } from '@weldsuite/i18n/locales/config'

export type Locale = Language
export const DEFAULT_LOCALE: Locale = 'en'
export const LOCALE_COOKIE = 'locale'

export type PortalStrings = typeof presentPortal

/** Is there a dictionary for this language? */
export type LocaleCheck = (locale: Locale) => boolean

/**
 * The portal language for a language tag, or undefined when there is no
 * dictionary for it. `stableOnly` is for what the browser sends: a language
 * still marked experimental is not picked by detection.
 */
function matchTag(tag: string | null | undefined, hasDictionary: LocaleCheck, stableOnly = false): Locale | undefined {
  const locale = resolveLanguage(tag, { stableOnly })
  return locale && hasDictionary(locale) ? locale : undefined
}

function cookieLocale(cookieHeader: string | null, hasDictionary: LocaleCheck): Locale | undefined {
  if (!cookieHeader) return undefined
  for (const part of cookieHeader.split(';')) {
    const [key, ...value] = part.trim().split('=')
    if (key !== LOCALE_COOKIE) continue
    let decoded = ''
    try {
      decoded = decodeURIComponent(value.join('='))
    } catch {
      return undefined
    }
    return matchTag(decoded, hasDictionary)
  }
  return undefined
}

function acceptedLocale(header: string | null, hasDictionary: LocaleCheck): Locale | undefined {
  if (!header) return undefined
  for (const part of header.split(',')) {
    const locale = matchTag(part.split(';')[0], hasDictionary, true)
    if (locale) return locale
  }
  return undefined
}

/** The language of a request among the languages `hasDictionary` accepts: the `locale` cookie, Accept-Language, English. */
export function pickLocale(hasDictionary: LocaleCheck, cookieHeader: string | null, acceptLanguage: string | null): Locale {
  return cookieLocale(cookieHeader, hasDictionary) ?? acceptedLocale(acceptLanguage, hasDictionary) ?? DEFAULT_LOCALE
}

/** `{name}` placeholders replaced by values; an unknown placeholder stays as written. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match))
}

/** A number as the language writes it (`4,5` in German), with at most `maximumFractionDigits` decimals. */
export function formatNumber(value: number, locale: Locale, maximumFractionDigits = 0): string {
  return new Intl.NumberFormat(localeConfig[locale].intlLocale, { maximumFractionDigits }).format(value)
}
