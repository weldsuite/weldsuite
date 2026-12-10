import { createServerFn } from '@tanstack/react-start'
import { getRequestHeader } from '@tanstack/react-start/server'
import { SIGN_DISCLOSURE_VERSION } from '@weldsuite/app-api-client/schemas/weldsign'
import { english, loadDictionary, localeFromAcceptLanguage, type Dictionary, type Locale } from '@/lib/i18n'

interface PageData {
  locale: Locale
  /** The dictionary of `locale`, so the server renders the page in it and the browser starts with it. */
  t: Dictionary
  disclosureVersion: string
}

/**
 * First-paint language, its text, and the disclosure version this portal
 * shows. A server function, so the schema package the version comes from
 * never ships to the browser, and only the one language is loaded.
 */
export const getPageData = createServerFn({ method: 'GET' }).handler(async (): Promise<PageData> => {
  const locale = localeFromAcceptLanguage(getRequestHeader('accept-language'))
  const t = await loadDictionary(locale).catch(() => null)
  // The text is bundled with the server, so this only falls back on a broken build.
  return t ? { locale, t, disclosureVersion: SIGN_DISCLOSURE_VERSION } : { locale: 'en', t: english, disclosureVersion: SIGN_DISCLOSURE_VERSION }
})
