/**
 * The portal's languages and the small text helpers around its strings. It
 * speaks every language WeldSuite does (`languages` in
 * @weldsuite/i18n/locales/config). The strings of English, Dutch, Spanish and
 * French are `boundPortal` in @weldsuite/i18n; the other languages are the
 * files in lib/locales, from the translation memory. The server picks the
 * language and sends that one dictionary with the page (lib/server-fns.ts),
 * so the browser never loads the others.
 *
 * Which language: the page's own (the workspace's `locale` from the backend),
 * else the browser's Accept-Language, else English. A tag matches on its
 * language (`de-AT` is `de`, `nb-NO` is `no`), and a language without a
 * dictionary (lib/server/dictionaries.ts decides) is skipped.
 */
import type { boundPortal } from '@weldsuite/i18n/locales/en/bound-portal'
import { languages, resolveLanguage, type Language } from '@weldsuite/i18n/locales/config'

export type Locale = Language
export const DEFAULT_LOCALE: Locale = 'en'

export type PortalStrings = typeof boundPortal

/** A page's language and its dictionary, as the server sends them. */
export interface Localized {
  locale: Locale
  strings: PortalStrings
}

/** Is there a dictionary for this language? Every language, unless the caller knows better. */
export type LocaleCheck = (locale: Locale) => boolean
const everyLocale: LocaleCheck = () => true

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (languages as readonly string[]).includes(value)
}

/**
 * `nl`, `nl-NL` or `NL_be` → `nl`, `nb-NO` → `no`; anything else, or a
 * language without a dictionary, → null. `stableOnly` is for what the browser
 * sends: a language still marked experimental is not picked by detection.
 */
export function matchLocale(value: string | null | undefined, hasDictionary: LocaleCheck = everyLocale, stableOnly = false): Locale | null {
  const locale = resolveLanguage(value, { stableOnly })
  return locale && hasDictionary(locale) ? locale : null
}

/** The best of our languages in an Accept-Language header, by its q-values; null when none is wanted. */
export function localeFromAcceptLanguage(header: string | null | undefined, hasDictionary: LocaleCheck = everyLocale): Locale | null {
  if (!header) return null
  let best: { locale: Locale; q: number } | null = null
  for (const part of header.split(',').slice(0, 32)) {
    const [tag, ...params] = part.split(';')
    const locale = matchLocale(tag, hasDictionary, true)
    if (!locale) continue
    const qParam = params.map((p) => p.trim()).find((p) => p.startsWith('q='))
    const q = qParam ? Number.parseFloat(qParam.slice(2)) : 1
    if (!Number.isFinite(q) || q <= 0) continue
    if (!best || q > best.q) best = { locale, q }
  }
  return best?.locale ?? null
}

/** The page's language wins, then the browser's, then English. */
export function chooseLocale(
  pageLocale: string | null | undefined,
  acceptLanguage: string | null | undefined,
  hasDictionary: LocaleCheck = everyLocale,
): Locale {
  return matchLocale(pageLocale, hasDictionary) ?? localeFromAcceptLanguage(acceptLanguage, hasDictionary) ?? DEFAULT_LOCALE
}

/** The `locale` of a route's loader data, when it has one. */
export function localeOfLoaderData(data: unknown): Locale | null {
  if (typeof data !== 'object' || data === null || !('locale' in data)) return null
  return isLocale(data.locale) ? data.locale : null
}

/** `{name}` placeholders replaced by values; an unknown placeholder stays as written. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match))
}
