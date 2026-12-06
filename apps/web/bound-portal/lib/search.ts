/**
 * The pages' query strings. A form posts to its own page (lib/server/form-posts.ts),
 * which answers 303 to the page again with what happened: `?done=topic|all`,
 * `?saved=topics|all`, `?status=…` or `?error=<reason>`. Anything else is
 * dropped. A `done` that the page's data does not bear out is ignored, so a
 * hand-made URL cannot claim an unsubscribe that did not happen.
 */

import { isFailureReason, type ConfirmStatus, type FailureReason, type RecipientPage, type UnsubscribeScope } from './contract'

export interface UnsubscribeSearch {
  done?: UnsubscribeScope
  error?: FailureReason
}

export interface PreferencesSearch {
  saved?: 'topics' | 'all'
  error?: FailureReason
}

export type ConfirmPageStatus = ConfirmStatus | 'failed'

export interface ConfirmSearch {
  status?: ConfirmPageStatus
}

export function parseUnsubscribeSearch(search: Record<string, unknown>): UnsubscribeSearch {
  const out: UnsubscribeSearch = {}
  if (search.done === 'topic' || search.done === 'all') out.done = search.done
  if (isFailureReason(search.error)) out.error = search.error
  return out
}

export function parsePreferencesSearch(search: Record<string, unknown>): PreferencesSearch {
  const out: PreferencesSearch = {}
  if (search.saved === 'topics' || search.saved === 'all') out.saved = search.saved
  if (isFailureReason(search.error)) out.error = search.error
  return out
}

export function parseConfirmSearch(search: Record<string, unknown>): ConfirmSearch {
  const status = search.status
  return status === 'confirmed' || status === 'expired' || status === 'invalid' || status === 'failed' ? { status } : {}
}

/** Whether every topic on the page is off. */
export function allUnsubscribed(page: RecipientPage): boolean {
  return page.topics.every((topic) => !topic.subscribed)
}

/** The unsubscribe that happened, when the page's data agrees with the query string. */
export function confirmedDone(page: RecipientPage, done: UnsubscribeScope | undefined): UnsubscribeScope | null {
  if (done === 'all') return allUnsubscribed(page) ? 'all' : null
  if (done === 'topic' && page.topic) {
    const topic = page.topics.find((one) => one.id === page.topic?.id)
    return topic?.subscribed ? null : 'topic'
  }
  return null
}
