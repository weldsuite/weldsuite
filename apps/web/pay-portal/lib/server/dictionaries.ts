/**
 * Server-only: the text of every language the portal speaks (see lib/i18n.ts).
 * English, Dutch, Spanish and French are the hand-kept modules of
 * @weldsuite/i18n; the other languages are lib/locales/<locale>.json, written
 * by `pnpm i18n:translate write`, and a file is only read when a page is in
 * its language. Never import this from a client file (a type import is fine):
 * it is only reached from server function handlers, so the browser bundle
 * carries none of the dictionaries.
 */

import { payPortal as en } from '@weldsuite/i18n/locales/en/pay-portal'
import { payPortal as es } from '@weldsuite/i18n/locales/es/pay-portal'
import { payPortal as fr } from '@weldsuite/i18n/locales/fr/pay-portal'
import { payPortal as nl } from '@weldsuite/i18n/locales/nl/pay-portal'
import type { Dictionary, Locale, PageText } from '../i18n'

const HAND_KEPT: Partial<Record<Locale, Dictionary>> = { en, nl, es, fr }

/** The translation memory's languages: one loader per file. */
const MEMORY = import.meta.glob<Dictionary>('../locales/*.json', { import: 'default' })

/**
 * A language's text. A language with no file yet (added to WeldSuite before
 * `pnpm i18n:translate write` ran) is English, and says so in its `locale`.
 */
export async function pageText(locale: Locale): Promise<PageText> {
  const handKept = HAND_KEPT[locale]
  if (handKept) return { locale, t: handKept }
  const load = MEMORY[`../locales/${locale}.json`]
  return load ? { locale, t: await load() } : { locale: 'en', t: en }
}
