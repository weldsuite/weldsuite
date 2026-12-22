/**
 * The portal's language types and the small text helpers around its
 * strings. It speaks every language WeldSuite does (`languages` in
 * @weldsuite/i18n/locales/config). The strings of English, Dutch, Spanish and
 * French are `bookingPortal` in @weldsuite/i18n; the other languages are the
 * files in lib/locales, from the translation memory. The server picks the
 * language and sends that one dictionary with the page (lib/page-data.ts), so
 * the browser never loads the others. Which dictionaries exist is decided by
 * lib/server/dictionaries.ts alone.
 *
 */
import type { bookingPortal } from '@weldsuite/i18n/locales/en/booking-portal'
import { localeConfig, type Language } from '@weldsuite/i18n/locales/config'

export type Locale = Language
export const DEFAULT_LOCALE: Locale = 'en'

export type PortalStrings = typeof bookingPortal

/** `{name}` placeholders replaced by values; an unknown placeholder stays as written. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match))
}

/** The Intl locale a language formats dates and numbers in. */
export function intlLocale(locale: Locale): string {
  return localeConfig[locale].intlLocale
}
