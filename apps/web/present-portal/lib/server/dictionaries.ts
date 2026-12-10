/**
 * Server-only: the dictionaries, one per language. English, Dutch, Spanish
 * and French are their `presentPortal` modules in @weldsuite/i18n, kept by
 * hand; typing them as `PortalStrings` is the guard that each has every key en
 * has. Every other language is lib/locales/<locale>.json: the English text
 * with the translation memory applied, written by `pnpm i18n:translate write`
 * (never edit those by hand). Each is read the first time a reader asks for
 * it, so the server does not parse all of them at start. The language
 * matching follows from what is here. Never import this from a client file: it
 * is only reached from server function handlers, so the browser bundle
 * carries none of them.
 */
import { presentPortal as en } from '@weldsuite/i18n/locales/en/present-portal'
import { presentPortal as nl } from '@weldsuite/i18n/locales/nl/present-portal'
import { presentPortal as es } from '@weldsuite/i18n/locales/es/present-portal'
import { presentPortal as fr } from '@weldsuite/i18n/locales/fr/present-portal'
import { resolveLanguage } from '@weldsuite/i18n/locales/config'
import { pickLocale, type Locale, type PortalStrings } from '@/lib/i18n'

const handKept: Partial<Record<Locale, PortalStrings>> = { en, nl, es, fr }

/** A loader per memory language file; none is read until a reader asks for it. */
const memoryFiles = import.meta.glob<PortalStrings>('../locales/*.json', { import: 'default' })

const memories = new Map<Locale, () => Promise<PortalStrings>>()
for (const [file, load] of Object.entries(memoryFiles)) {
  const name = file.slice(file.lastIndexOf('/') + 1).replace(/\.json$/, '')
  const locale = resolveLanguage(name)
  if (locale && locale === name) memories.set(locale, load)
}

/** Is there a dictionary for this language? */
export function hasDictionary(locale: Locale): boolean {
  return handKept[locale] !== undefined || memories.has(locale)
}

/** The dictionary of a language. English when there is none, which the language matching never picks. */
export async function dictionaryFor(locale: Locale): Promise<PortalStrings> {
  const kept = handKept[locale]
  if (kept) return kept
  const load = memories.get(locale)
  return load ? load() : en
}

/** The language of a request: the `locale` cookie, Accept-Language, English. */
export function localeFromRequest(cookieHeader: string | null, acceptLanguage: string | null): Locale {
  return pickLocale(hasDictionary, cookieHeader, acceptLanguage)
}
