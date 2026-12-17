import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import type { Locale, PortalStrings } from '@/lib/i18n'
import { appOrigin, publicOrigin } from '@/lib/server/config'
import { dictionaryFor, localeFromRequest } from '@/lib/server/dictionaries'

export interface PageData {
  locale: Locale
  strings: PortalStrings
  /** This portal's origin, for the example link on the start page. */
  publicOrigin: string
  /** The platform's origin, where a workspace member signs in; null when the install names none. */
  appOrigin: string | null
}

/**
 * The language of the request, its dictionary and the two origins the page
 * links to. A server function, so the dictionaries stay out of the browser
 * bundle: the page carries just the one the guest needs.
 */
export const getPageData = createServerFn({ method: 'GET' }).handler(async (): Promise<PageData> => {
  const request = getRequest()
  const locale = localeFromRequest(request.headers.get('cookie'), request.headers.get('accept-language'))
  return {
    locale,
    strings: await dictionaryFor(locale),
    publicOrigin: publicOrigin(request.headers),
    appOrigin: appOrigin(),
  }
})
