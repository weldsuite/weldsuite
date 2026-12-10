/**
 * Server-only: the dictionaries, one per language. English, Dutch, Spanish
 * and French are their `boundPortal` modules in @weldsuite/i18n, kept by
 * hand; typing them as `PortalStrings` is the guard that each has every key en
 * has. Every other language is lib/locales/<locale>.json: the English text
 * with the translation memory applied, written by `pnpm i18n:translate write`
 * (never edit those by hand). Each is read the first time a reader asks for
 * it, so the server does not parse all of them at start. Never import this
 * from a client file: it is only reached from server function handlers and
 * route server handlers, so the browser bundle carries none of them.
 */
import { boundPortal as en } from '@weldsuite/i18n/locales/en/bound-portal'
import { boundPortal as es } from '@weldsuite/i18n/locales/es/bound-portal'
import { boundPortal as fr } from '@weldsuite/i18n/locales/fr/bound-portal'
import { boundPortal as nl } from '@weldsuite/i18n/locales/nl/bound-portal'
import { resolveLanguage } from '@weldsuite/i18n/locales/config'
import { chooseLocale, type Locale, type Localized, type PortalStrings } from '../i18n'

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

/** The dictionary of a language. English when there is none, which `localize` never picks. */
export async function dictionaryFor(locale: Locale): Promise<PortalStrings> {
  const kept = handKept[locale]
  if (kept) return kept
  const load = memories.get(locale)
  return load ? load() : en
}

/** The language of a page (its own, else the browser's, else English) and its dictionary. */
export async function localize(pageLocale: string | null | undefined, acceptLanguage: string | null | undefined): Promise<Localized> {
  const locale = chooseLocale(pageLocale, acceptLanguage, hasDictionary)
  return { locale, strings: await dictionaryFor(locale) }
}
