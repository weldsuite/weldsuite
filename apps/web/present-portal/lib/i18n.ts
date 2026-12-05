/**
 * The portal's languages and the small text helpers around its strings. The
 * strings live in @weldsuite/i18n (`presentPortal`: en, nl, es and fr); the
 * server picks the language and sends that one dictionary with the page
 * (lib/page-data.ts), so the browser never loads the others.
 *
 * Which language: the `locale` cookie (the convention of @weldsuite/i18n's
 * cookie adapter), then Accept-Language, then English.
 */
import type { presentPortal } from '@weldsuite/i18n/locales/en/present-portal'

export type Locale = 'en' | 'nl' | 'es' | 'fr'
export const DEFAULT_LOCALE: Locale = 'en'
export const LOCALE_COOKIE = 'locale'

export type PortalStrings = typeof presentPortal

const LOCALES: readonly string[] = ['en', 'nl', 'es', 'fr'] satisfies readonly Locale[]

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && LOCALES.includes(value)
}

function cookieLocale(cookieHeader: string | null): Locale | undefined {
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
    return isLocale(decoded) ? decoded : undefined
  }
  return undefined
}

function acceptedLocale(header: string | null): Locale | undefined {
  if (!header) return undefined
  for (const part of header.split(',')) {
    const lang = part.split(';')[0]?.trim().toLowerCase().split('-')[0]
    if (isLocale(lang)) return lang
  }
  return undefined
}

/** The language of a request: the `locale` cookie, Accept-Language, English. */
export function localeFromRequest(cookieHeader: string | null, acceptLanguage: string | null): Locale {
  return cookieLocale(cookieHeader) ?? acceptedLocale(acceptLanguage) ?? DEFAULT_LOCALE
}

/** `{name}` placeholders replaced by values; an unknown placeholder stays as written. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match))
}
