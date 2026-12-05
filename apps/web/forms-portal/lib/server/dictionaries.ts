/**
 * Server-only: the dictionaries, one per language the portal speaks. Adding a
 * language is adding its `formsPortal` file to @weldsuite/i18n and its entry
 * here; the language matching follows from this list. Typing them as
 * `PortalStrings` is the guard that each has every key en has. Never import
 * this from a client file (a type import is fine): it is only reached from
 * server function handlers, so the browser bundle carries none of them.
 */
import { formsPortal as en } from '@weldsuite/i18n/locales/en/forms-portal'
import { formsPortal as nl } from '@weldsuite/i18n/locales/nl/forms-portal'
import { formsPortal as es } from '@weldsuite/i18n/locales/es/forms-portal'
import { formsPortal as fr } from '@weldsuite/i18n/locales/fr/forms-portal'
import { pickLocale, type PortalStrings } from '@/lib/i18n'

const dictionaries = { en, nl, es, fr } satisfies Record<string, PortalStrings>

export type Locale = keyof typeof dictionaries

const LOCALES = Object.keys(dictionaries) as Locale[]

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value)
}

export function dictionaryFor(locale: Locale): PortalStrings {
  return dictionaries[locale]
}

/** The language of a request: the form's own (when there is a dictionary for it), the `locale` cookie, Accept-Language, English. */
export function localeFromRequest(cookieHeader: string | null, acceptLanguage: string | null, formLanguage?: string | null): Locale {
  return pickLocale(isLocale, cookieHeader, acceptLanguage, formLanguage)
}
