/**
 * The portal's language types and the small text helpers around its
 * strings. It speaks every language WeldSuite does (`languages` in
 * @weldsuite/i18n/locales/config). The strings of English, Dutch, Spanish and
 * French are `presentPortal` in @weldsuite/i18n; the other languages are the
 * files in lib/locales, from the translation memory. The server picks the
 * language and sends that one dictionary with the page (lib/page-data.ts), so
 * the browser never loads the others. Which dictionaries exist is decided by
 * lib/server/dictionaries.ts alone.
 *
 * Which language is `localeFromRequest` in lib/server/dictionaries.ts, by
 * `requestLocale` of @weldsuite/i18n/portal.
 */
import type { presentPortal } from '@weldsuite/i18n/locales/en/present-portal'
import { localeConfig, type Language } from '@weldsuite/i18n/locales/config'

export type Locale = Language
export const DEFAULT_LOCALE: Locale = 'en'

export type PortalStrings = typeof presentPortal

/** `{name}` placeholders replaced by values; an unknown placeholder stays as written. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match))
}

/** A number as the language writes it (`4,5` in German), with at most `maximumFractionDigits` decimals. */
export function formatNumber(value: number, locale: Locale, maximumFractionDigits = 0): string {
  return new Intl.NumberFormat(localeConfig[locale].intlLocale, { maximumFractionDigits }).format(value)
}
