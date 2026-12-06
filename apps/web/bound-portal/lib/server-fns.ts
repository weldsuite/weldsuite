/**
 * The server functions the pages call. They run on the server only: the
 * backend's address stays in the environment (lib/server/config.ts), the
 * dictionaries stay out of the browser bundle, and the browser talks to this
 * app alone. The token functions are POST, so the token (the reader's only
 * credential) is never in a query string. Their inputs are checked by hand,
 * which keeps zod out of the browser bundle.
 */

import { createServerFn } from '@tanstack/react-start'
import { getRequest, setResponseStatus } from '@tanstack/react-start/server'
import type { ConfirmResult, PageKind, RecipientPage, Result } from './contract'
import { chooseLocale, type Localized } from './i18n'
import { confirm, getPage } from './server/backend'
import { dictionaryFor } from './server/dictionaries'

export interface LoadedPage extends Localized {
  result: Result<RecipientPage>
}

export interface ConfirmOutcome extends Localized {
  result: Result<ConfirmResult>
}

function tokenOf(input: unknown): string {
  const token = typeof input === 'object' && input !== null && 'token' in input ? input.token : undefined
  if (typeof token !== 'string' || token.length > 300) throw new Error('invalid input')
  return token
}

function pageInput(input: unknown): { token: string; kind: PageKind } {
  const kind = typeof input === 'object' && input !== null && 'kind' in input ? input.kind : undefined
  if (kind !== 'unsubscribe' && kind !== 'preferences') throw new Error('invalid input')
  return { token: tokenOf(input), kind }
}

function localized(pageLocale: string | null | undefined): Localized {
  const locale = chooseLocale(pageLocale, getRequest().headers.get('accept-language'))
  return { locale, strings: dictionaryFor(locale) }
}

/** The browser's language and its strings, for a page without a token (a dead link, the 404). */
export const getRootPage = createServerFn({ method: 'GET' }).handler((): Localized => localized(null))

/** The unsubscribe or preferences page for a link. A link that does not work answers 404. */
export const loadRecipientPage = createServerFn({ method: 'POST' })
  .validator(pageInput)
  .handler(async ({ data }): Promise<LoadedPage> => {
    const result = await getPage(data.kind, data.token, getRequest().headers)
    if (!result.ok && result.reason === 'not_found') setResponseStatus(404)
    return { result, ...localized(result.ok ? result.data.locale : null) }
  })

/**
 * Confirms a double opt-in. The confirm page calls it from the browser once it
 * has loaded, never while rendering on the server: a link scanner that fetches
 * the URL without running scripts confirms nothing.
 */
export const confirmSubscription = createServerFn({ method: 'POST' })
  .validator((input: unknown) => ({ token: tokenOf(input) }))
  .handler(async ({ data }): Promise<ConfirmOutcome> => {
    const result = await confirm(data.token, getRequest().headers)
    return { result, ...localized(result.ok ? result.data.locale : null) }
  })
