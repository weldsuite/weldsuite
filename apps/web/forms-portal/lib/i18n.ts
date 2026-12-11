/**
 * The portal's language types and the small text helpers around its
 * strings. It speaks every language WeldSuite does (`languages` in
 * @weldsuite/i18n/locales/config). The strings of English, Dutch, Spanish and
 * French are `formsPortal` in @weldsuite/i18n; the other languages are the
 * files in lib/locales, from the translation memory. The server picks the
 * language and sends that one dictionary with the page (lib/page-data.ts), so
 * the browser never loads the others. Which dictionaries exist is decided by
 * lib/server/dictionaries.ts alone.
 *
 * Which language is `localeFromRequest` in lib/server/dictionaries.ts, by
 * `requestLocale` of @weldsuite/i18n/portal.
 */
import type { formsPortal } from '@weldsuite/i18n/locales/en/forms-portal'
import type { Language } from '@weldsuite/i18n/locales/config'

export type Locale = Language
export const DEFAULT_LOCALE: Locale = 'en'

export type PortalStrings = typeof formsPortal

/** `{name}` placeholders replaced by values; an unknown placeholder stays as written. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match))
}
