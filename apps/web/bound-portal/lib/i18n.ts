/**
 * The portal's languages and the small text helpers around its strings. The
 * strings live in @weldsuite/i18n (`boundPortal`: en, nl, es and fr); the
 * server picks the language and sends that one dictionary with the page
 * (lib/server-fns.ts), so the browser never loads the others.
 *
 * Which language: the page's own (the workspace's `locale` from the backend),
 * else the browser's Accept-Language, else English.
 */
import type { boundPortal } from '@weldsuite/i18n/locales/en/bound-portal'

export type Locale = 'en' | 'nl' | 'es' | 'fr'
export const DEFAULT_LOCALE: Locale = 'en'
export const LOCALES: readonly Locale[] = ['en', 'nl', 'es', 'fr']

export type PortalStrings = typeof boundPortal

/** A page's language and its dictionary, as the server sends them. */
export interface Localized {
  locale: Locale
  strings: PortalStrings
}

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value)
}

/** `nl`, `nl-NL` or `NL_be` → `nl`; anything else → null. */
export function matchLocale(value: string | null | undefined): Locale | null {
  const primary = value?.trim().toLowerCase().split(/[-_]/)[0]
  return isLocale(primary) ? primary : null
}

/** The best of our languages in an Accept-Language header, by its q-values; null when none is wanted. */
export function localeFromAcceptLanguage(header: string | null | undefined): Locale | null {
  if (!header) return null
  let best: { locale: Locale; q: number } | null = null
  for (const part of header.split(',').slice(0, 32)) {
    const [tag, ...params] = part.split(';')
    const locale = matchLocale(tag)
    if (!locale) continue
    const qParam = params.map((p) => p.trim()).find((p) => p.startsWith('q='))
    const q = qParam ? Number.parseFloat(qParam.slice(2)) : 1
    if (!Number.isFinite(q) || q <= 0) continue
    if (!best || q > best.q) best = { locale, q }
  }
  return best?.locale ?? null
}

/** The page's language wins, then the browser's, then English. */
export function chooseLocale(pageLocale: string | null | undefined, acceptLanguage: string | null | undefined): Locale {
  return matchLocale(pageLocale) ?? localeFromAcceptLanguage(acceptLanguage) ?? DEFAULT_LOCALE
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
