/**
 * The calls to the WeldSuite server's `/public/bound/pages/*` routes (see
 * lib/contract.ts). They run on the server only. The token is the reader's
 * only credential: it goes into the backend's path and nowhere else, and
 * neither it nor the URL is ever logged.
 *
 * Each call passes the reader's address, user agent and language on: the
 * server records them with a consent change and rate-limits by address.
 */

import type { z } from 'zod'
import { isPlausibleToken, type ConfirmResult, type FailureReason, type PageKind, type RecipientPage, type Result, type UnsubscribeScope } from '../contract'
import { backendBaseUrl } from './config'
import { confirmResponseSchema, pageResponseSchema, unsubscribeResponseSchema } from './schemas'

const TIMEOUT_MS = 15_000

function failure(reason: FailureReason): { ok: false; reason: FailureReason } {
  return { ok: false, reason }
}

/** What an HTTP status means for the page. */
export function reasonForStatus(status: number): FailureReason {
  if (status === 404 || status === 410) return 'not_found'
  if (status === 409) return 'conflict'
  if (status === 429) return 'rate_limited'
  if (status === 503) return 'unavailable'
  if (status === 400 || status === 422) return 'invalid'
  return 'network'
}

/** The reader's headers the backend reads: X-Forwarded-For (as the ingress set it), User-Agent, Accept-Language. */
export function readerHeaders(from: Headers): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const name of ['x-forwarded-for', 'user-agent', 'accept-language']) {
    const value = from.get(name)
    if (value) headers[name] = value.slice(0, 1024)
  }
  return headers
}

function pagesUrl(path: string, token: string): string | null {
  const base = backendBaseUrl()
  if (!base || !isPlausibleToken(token)) return null
  return `${base}/public/bound/pages/${path}/${encodeURIComponent(token)}`
}

async function call(url: string, from: Headers, init: RequestInit = {}): Promise<Response | null> {
  try {
    return await fetch(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Accept: 'application/json', ...readerHeaders(from), ...init.headers },
    })
  } catch {
    return null
  }
}

async function callJson<S extends z.ZodType<{ data: unknown }>>(
  url: string,
  schema: S,
  from: Headers,
  init?: RequestInit,
): Promise<Result<z.infer<S>['data']>> {
  const response = await call(url, from, init)
  if (!response) return failure('network')
  if (!response.ok) return failure(reasonForStatus(response.status))
  const parsed = schema.safeParse(await response.json().catch(() => null))
  return parsed.success ? { ok: true, data: parsed.data.data } : failure('network')
}

function jsonBody(method: 'POST' | 'PUT', body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

/** A token that cannot be one is as unknown as a revoked one, and costs no call. */
const unknownToken = failure('not_found')

export async function getPage(kind: PageKind, token: string, from: Headers): Promise<Result<RecipientPage>> {
  const url = pagesUrl(kind, token)
  return url ? callJson(url, pageResponseSchema, from) : unknownToken
}

export async function unsubscribe(
  token: string,
  input: { scope: UnsubscribeScope; reason?: string },
  from: Headers,
): Promise<Result<{ status: string }>> {
  const url = pagesUrl('unsubscribe', token)
  return url ? callJson(url, unsubscribeResponseSchema, from, jsonBody('POST', input)) : unknownToken
}

export async function savePreferences(
  token: string,
  topics: { id: string; subscribed: boolean }[],
  from: Headers,
): Promise<Result<RecipientPage>> {
  const url = pagesUrl('preferences', token)
  return url ? callJson(url, pageResponseSchema, from, jsonBody('PUT', { topics })) : unknownToken
}

/**
 * Confirms a double opt-in. An unknown token is `invalid` and a gone one
 * `expired`, whether the server says so in the body or with 404 / 410.
 */
export async function confirm(token: string, from: Headers): Promise<Result<ConfirmResult>> {
  const invalid: Result<ConfirmResult> = { ok: true, data: { status: 'invalid', topics: [] } }
  const url = pagesUrl('confirm', token)
  if (!url) return invalid
  const response = await call(url, from, { method: 'POST' })
  if (!response) return failure('network')
  if (response.status === 404) return invalid
  if (response.status === 410) return { ok: true, data: { status: 'expired', topics: [] } }
  if (!response.ok) return failure(reasonForStatus(response.status))
  const parsed = confirmResponseSchema.safeParse(await response.json().catch(() => null))
  return parsed.success ? { ok: true, data: parsed.data.data } : failure('network')
}
