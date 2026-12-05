/**
 * The portal's language matching and the small text helpers around its
 * strings. The strings themselves live in @weldsuite/i18n (`formsPortal`, one
 * file per language); the server picks the language and sends that one
 * dictionary with the page (lib/page-data.ts), so the browser never loads the
 * others. Which languages exist is decided by lib/server/dictionaries.ts alone.
 *
 * Which language: the form's own `presentation.language`, then the `locale`
 * cookie (the convention of @weldsuite/i18n's cookie adapter), then
 * Accept-Language, then English. A language without a dictionary is skipped.
 */
import type { formsPortal } from '@weldsuite/i18n/locales/en/forms-portal'
import type { Locale } from '@/lib/server/dictionaries'

export type { Locale }
export const DEFAULT_LOCALE: Locale = 'en'
export const LOCALE_COOKIE = 'locale'

export type PortalStrings = typeof formsPortal

/** Is there a dictionary for this language? */
export type LocaleCheck = (value: unknown) => value is Locale

/** The portal language for a language tag (`nl-BE` is `nl`), or undefined when there is no dictionary for it. */
function matchTag(tag: string | null | undefined, isLocale: LocaleCheck): Locale | undefined {
  const primary = tag?.trim().toLowerCase().split('-')[0]
  return isLocale(primary) ? primary : undefined
}

function cookieLocale(cookieHeader: string | null, isLocale: LocaleCheck): Locale | undefined {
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

function acceptedLocale(header: string | null, isLocale: LocaleCheck): Locale | undefined {
  if (!header) return undefined
  for (const part of header.split(',')) {
    const locale = matchTag(part.split(';')[0], isLocale)
    if (locale) return locale
  }
  return undefined
}

/**
 * The language of a request among the languages `isLocale` accepts: the
 * form's own (when there is a dictionary for it), the `locale` cookie,
 * Accept-Language, English.
 */
export function pickLocale(
  isLocale: LocaleCheck,
  cookieHeader: string | null,
  acceptLanguage: string | null,
  formLanguage?: string | null,
): Locale {
  return (
    matchTag(formLanguage, isLocale) ??
    cookieLocale(cookieHeader, isLocale) ??
    acceptedLocale(acceptLanguage, isLocale) ??
    DEFAULT_LOCALE
  )
}

/** `{name}` placeholders replaced by values; an unknown placeholder stays as written. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match))
}
