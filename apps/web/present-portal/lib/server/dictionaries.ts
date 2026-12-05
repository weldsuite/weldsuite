/**
 * Server-only: the dictionaries, one per language. Typing them as
 * `PortalStrings` is the guard that each has every key en has. Never import this from a client file:
 * it is only reached from server function handlers, so the browser bundle
 * carries neither.
 */
import { presentPortal as en } from '@weldsuite/i18n/locales/en/present-portal'
import { presentPortal as nl } from '@weldsuite/i18n/locales/nl/present-portal'
import { presentPortal as es } from '@weldsuite/i18n/locales/es/present-portal'
import { presentPortal as fr } from '@weldsuite/i18n/locales/fr/present-portal'
import type { Locale, PortalStrings } from '@/lib/i18n'

const dictionaries: Record<Locale, PortalStrings> = { en, nl, es, fr }

export function dictionaryFor(locale: Locale): PortalStrings {
  return dictionaries[locale]
}
