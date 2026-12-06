/**
 * Server-only: the dictionaries, one per language. Typing them as
 * `PortalStrings` is the guard that each has every key en has. Never import
 * this from a client file: it is only reached from server function handlers
 * and route server handlers, so the browser bundle carries none of them.
 */
import { boundPortal as en } from '@weldsuite/i18n/locales/en/bound-portal'
import { boundPortal as es } from '@weldsuite/i18n/locales/es/bound-portal'
import { boundPortal as fr } from '@weldsuite/i18n/locales/fr/bound-portal'
import { boundPortal as nl } from '@weldsuite/i18n/locales/nl/bound-portal'
import type { Locale, PortalStrings } from '../i18n'

const dictionaries: Record<Locale, PortalStrings> = { en, nl, es, fr }

export function dictionaryFor(locale: Locale): PortalStrings {
  return dictionaries[locale]
}
