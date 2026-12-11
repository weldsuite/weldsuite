/**
 * Server-only: the dictionaries, one per language the portal speaks. English,
 * Dutch, Spanish and French are their `formsPortal` modules in
 * @weldsuite/i18n, kept by hand; typing them as `PortalStrings` is the guard
 * that each has every key en has. Every other language is
 * lib/locales/<locale>.json: the English text with the translation memory
 * applied, written by `pnpm i18n:translate write` (never edit those by hand).
 * Each is read the first time a reader asks for it, so the server does not
 * parse all of them at start. The language matching follows from what is
 * here. Never import this from a client file (a type import is fine): it is
 * only reached from server function handlers, so the browser bundle carries
 * none of them.
 */
import { formsPortal as en } from '@weldsuite/i18n/locales/en/forms-portal'
import { formsPortal as nl } from '@weldsuite/i18n/locales/nl/forms-portal'
import { formsPortal as es } from '@weldsuite/i18n/locales/es/forms-portal'
import { formsPortal as fr } from '@weldsuite/i18n/locales/fr/forms-portal'
import { portalDictionaries, requestLocale } from '@weldsuite/i18n/portal'
import type { Locale, PortalStrings } from '@/lib/i18n'

const dictionaries = portalDictionaries<PortalStrings>(
  { en, nl, es, fr },
  import.meta.glob<PortalStrings>('../locales/*.json', { import: 'default' }),
)

/** Is there a dictionary for this language? */
export const hasDictionary: (locale: Locale) => boolean = dictionaries.has

/** The dictionary of a language. English when there is none, which the language matching never picks. */
export const dictionaryFor: (locale: Locale) => Promise<PortalStrings> = dictionaries.get

/** The language of a request: the form's own (when there is a dictionary for it), the `locale` cookie, Accept-Language, English. */
export function localeFromRequest(cookieHeader: string | null, acceptLanguage: string | null, formLanguage?: string | null): Locale {
  return requestLocale(hasDictionary, { preferred: formLanguage, cookieHeader, acceptLanguage })
}
