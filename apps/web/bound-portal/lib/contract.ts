/**
 * What the WeldSuite server serves the portal, unauthenticated, under
 * `/public/bound/pages` (WeldBound's design doc; the zod schemas that check
 * the answers are server-only, in lib/server/schemas.ts):
 *
 *   GET  /public/bound/pages/unsubscribe/{t}   the page (t = a send's `u` token or a person's `p` token)
 *   POST /public/bound/pages/unsubscribe/{t}   { scope: "topic" | "all", reason? } -> { status: "unsubscribed" }
 *   GET  /public/bound/pages/preferences/{t}   the page
 *   PUT  /public/bound/pages/preferences/{t}   { topics: [{ id, subscribed }] } -> the page
 *   POST /public/bound/pages/confirm/{token}   -> { status: "confirmed" | "expired" | "invalid", workspace, topics }
 *
 * Success is `{ data }`, failure `{ error: { code, message } }`: 404 an unknown
 * or revoked token, 409 a change the server refuses, 422 invalid input, 429
 * too many requests. This file is plain types and constants, safe for the
 * browser bundle.
 */

export type FailureReason = 'not_found' | 'conflict' | 'rate_limited' | 'unavailable' | 'invalid' | 'network'
export const FAILURE_REASONS: readonly FailureReason[] = ['not_found', 'conflict', 'rate_limited', 'unavailable', 'invalid', 'network']

export type Result<T> = { ok: true; data: T } | { ok: false; reason: FailureReason }

export interface PageWorkspace {
  name: string
  logoUrl?: string | null
  color?: string | null
}

export interface PageTopic {
  id: string
  name: string
  description?: string | null
  subscribed: boolean
}

/** The unsubscribe and preferences pages' data. */
export interface RecipientPage {
  workspace: PageWorkspace
  /** Masked by the server: `j***@example.com`. */
  email: string
  locale?: string | null
  /** The topic the email was sent for; null for a preferences link or a send without one. */
  topic?: { id: string; name: string } | null
  topics: PageTopic[]
}

export type PageKind = 'unsubscribe' | 'preferences'

export type UnsubscribeScope = 'topic' | 'all'

export type ConfirmStatus = 'confirmed' | 'expired' | 'invalid'

export interface ConfirmResult {
  status: ConfirmStatus
  workspace?: PageWorkspace | null
  /** Optional: the workspace's language, when the server sends it. */
  locale?: string | null
  topics: { id: string; name: string }[]
}

/** The reasons a reader can pick; `reason` goes to the server as `<choice>` or `<choice>: <their words>`. */
export const UNSUBSCRIBE_REASONS = ['too_many', 'not_relevant', 'never_signed_up', 'other'] as const
export type UnsubscribeReason = (typeof UNSUBSCRIBE_REASONS)[number]

/** The server keeps 255 characters (`bound_subscriptions.unsubscribe_reason`). */
export const REASON_MAX = 255
/** What the reader may type: more than the server keeps, so the counter never surprises. */
export const DETAILS_MAX = 500

export function isUnsubscribeReason(value: unknown): value is UnsubscribeReason {
  return typeof value === 'string' && (UNSUBSCRIBE_REASONS as readonly string[]).includes(value)
}

/** The reason to store: the choice, then what the reader wrote, cut to what the server keeps. */
export function unsubscribeReason(choice: unknown, details: unknown): string | undefined {
  const picked = isUnsubscribeReason(choice) ? choice : null
  const text = typeof details === 'string' ? details.replace(/\s+/g, ' ').trim() : ''
  if (!picked && !text) return undefined
  let reason: string = picked ?? `other: ${text}`
  if (picked && text) reason = `${picked}: ${text}`
  return [...reason].slice(0, REASON_MAX).join('')
}

/**
 * The shapes a token can have (rust/crates/bound-domain/src/tokens.rs): dot-separated parts of
 * `[A-Za-z0-9_-]`, at most 64 each: `<workspace>.<id>.<sig>`, or `<workspace>.<random>` for a
 * double opt-in. A token that cannot be one costs no backend call.
 */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{1,64}(?:\.[A-Za-z0-9_-]{1,64}){1,3}$/

export function isPlausibleToken(token: string): boolean {
  return token.length <= 256 && TOKEN_SHAPE.test(token)
}

export function isFailureReason(value: unknown): value is FailureReason {
  return typeof value === 'string' && (FAILURE_REASONS as readonly string[]).includes(value)
}
