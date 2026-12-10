import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import type { Locale, PortalStrings } from '@/lib/i18n'
import { dictionaryFor, localeFromRequest } from '@/lib/server/dictionaries'

export interface PageData {
  locale: Locale
  strings: PortalStrings
}

/**
 * The language of the request and its dictionary. A server function, so the
 * dictionaries stay out of the browser bundle: the page carries just the one
 * the reader needs.
 */
export const getPageData = createServerFn({ method: 'GET' }).handler(async (): Promise<PageData> => {
  const request = getRequest()
  const locale = localeFromRequest(request.headers.get('cookie'), request.headers.get('accept-language'))
  return { locale, strings: await dictionaryFor(locale) }
})
