/**
 * Server-only: the dictionaries, one per language. English, Dutch, Spanish
 * and French are their `bookingPortal` modules in @weldsuite/i18n, kept by hand;
 * typing them as `PortalStrings` is the guard that each has every key en has.
 * Every other language is lib/locales/<locale>.json: the English text with
 * the translation memory applied, written by `pnpm i18n:translate write`
 * (never edit those by hand). Each is read the first time a booker asks for
 * it, so the server does not parse all of them at start. Never import this
 * from a client file: it is only reached from server function handlers, so
 * the browser bundle carries none of them.
 */
import { bookingPortal as en } from '@weldsuite/i18n/locales/en/booking-portal'
import { bookingPortal as nl } from '@weldsuite/i18n/locales/nl/booking-portal'
import { bookingPortal as es } from '@weldsuite/i18n/locales/es/booking-portal'
import { bookingPortal as fr } from '@weldsuite/i18n/locales/fr/booking-portal'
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

/** The language of a request: the `locale` cookie, Accept-Language, English. */
export function localeFromRequest(cookieHeader: string | null, acceptLanguage: string | null): Locale {
  return requestLocale(hasDictionary, { cookieHeader, acceptLanguage })
}
