/**
 * Server-only: the pages' forms, posted the plain HTML way (with or without
 * JavaScript, the same path). Each handler calls the backend and answers 303
 * back to its page with what happened in the query string (lib/search.ts):
 * post, redirect, get, so a reload never posts twice.
 */

import { isPlausibleToken, unsubscribeReason, type FailureReason } from '../contract'
import { confirm, savePreferences, unsubscribe } from './backend'

/** A form of a few fields: anything bigger is not one of ours. */
const MAX_FORM_BYTES = 16 * 1024
const MAX_TOPICS = 200

function seeOther(path: string, params: Record<string, string> = {}): Response {
  const query = new URLSearchParams(params).toString()
  return new Response(null, {
    status: 303,
    headers: { Location: query ? `${path}?${query}` : path, 'Cache-Control': 'no-store' },
  })
}

/** The urlencoded form of a request, or null when it is not one (or too big). */
export async function readForm(request: Request): Promise<URLSearchParams | null> {
  const type = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
  if (type !== 'application/x-www-form-urlencoded') return null
  const length = Number(request.headers.get('content-length') ?? Number.NaN)
  if (!Number.isFinite(length) || length > MAX_FORM_BYTES) return null
  const text = await request.text().catch(() => null)
  if (text === null || text.length > MAX_FORM_BYTES) return null
  return new URLSearchParams(text)
}

function failed(path: string, reason: FailureReason): Response {
  return seeOther(path, { error: reason })
}

export async function postUnsubscribe(request: Request, token: string): Promise<Response> {
  const path = `/unsubscribe/${encodeURIComponent(token)}`
  if (!isPlausibleToken(token)) return seeOther(path)
  const form = await readForm(request)
  const scope = form?.get('scope')
  if (!form || (scope !== 'topic' && scope !== 'all')) return failed(path, 'invalid')
  const reason = unsubscribeReason(form.get('reason'), form.get('details'))
  const result = await unsubscribe(token, reason ? { scope, reason } : { scope }, request.headers)
  return result.ok ? seeOther(path, { done: scope }) : failed(path, result.reason)
}

export async function postPreferences(request: Request, token: string): Promise<Response> {
  const path = `/preferences/${encodeURIComponent(token)}`
  if (!isPlausibleToken(token)) return seeOther(path)
  const form = await readForm(request)
  if (!form) return failed(path, 'invalid')
  const ids = [...new Set(form.getAll('topic'))].filter((id) => id.length > 0 && id.length <= 64)
  if (ids.length === 0 || ids.length > MAX_TOPICS) return failed(path, 'invalid')
  const everything = form.get('intent') === 'unsubscribe_all'
  const on = new Set(form.getAll('subscribed'))
  const topics = ids.map((id) => ({ id, subscribed: !everything && on.has(id) }))
  const result = await savePreferences(token, topics, request.headers)
  return result.ok ? seeOther(path, { saved: everything ? 'all' : 'topics' }) : failed(path, result.reason)
}

/** The no-script fallback of the confirm page: the reader pressed the button. */
export async function postConfirm(request: Request, token: string): Promise<Response> {
  const path = `/confirm/${encodeURIComponent(token)}`
  const result = await confirm(token, request.headers)
  return seeOther(path, { status: result.ok ? result.data.status : 'failed' })
}
