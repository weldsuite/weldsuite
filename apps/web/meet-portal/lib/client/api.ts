/**
 * The page's calls, to its own `/api/*` (lib/server/proxy.ts passes them on
 * to the backend's `/public/meet/*`). Every answer is parsed against
 * lib/contract.ts; a call never throws: it answers `ok: false` with the
 * backend's error code, `NETWORK` when nothing answered, or `BAD_RESPONSE`.
 */
import type { z } from 'zod'
import {
  errorEnvelopeSchema,
  joinResultSchema,
  meetingInfoSchema,
  messagePageSchema,
  messageSchema,
  type JoinResult,
  type MeetingInfo,
  type MeetingMessage,
  type MessagePage,
} from '@/lib/contract'

export interface ApiFailure {
  ok: false
  /** The HTTP status; 0 when nothing answered. */
  status: number
  /** The backend's error code (`NOT_FOUND`, `RATE_LIMITED`, …), `NETWORK` or `BAD_RESPONSE`. */
  code: string
}
export type ApiResult<T> = { ok: true; data: T } | ApiFailure

/** The error code of a failed answer: the backend's own, else one from the status. */
function errorCode(json: unknown, status: number): string {
  const envelope = errorEnvelopeSchema.safeParse(json)
  if (envelope.success) return envelope.data.error.code
  return status === 429 ? 'RATE_LIMITED' : `HTTP_${status}`
}

async function call<S extends z.ZodType>(schema: S, path: string, init: RequestInit = {}): Promise<ApiResult<z.infer<S>>> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      ...init,
      credentials: 'same-origin',
      headers: { Accept: 'application/json', ...init.headers },
    })
  } catch {
    return { ok: false, status: 0, code: 'NETWORK' }
  }
  const json: unknown = await res.json().catch(() => null)
  if (!res.ok) {
    return { ok: false, status: res.status, code: errorCode(json, res.status) }
  }
  const data = schema.safeParse((json as { data?: unknown } | null)?.data)
  return data.success ? { ok: true, data: data.data } : { ok: false, status: res.status, code: 'BAD_RESPONSE' }
}

function meetingPath(workspaceId: string, joinCode: string): string {
  return `/meetings/${encodeURIComponent(workspaceId)}/${encodeURIComponent(joinCode)}`
}

function bearer(guestToken: string): Record<string, string> {
  return { Authorization: `Bearer ${guestToken}` }
}

/** What the landing page shows about a meeting. */
export function getMeeting(workspaceId: string, joinCode: string): Promise<ApiResult<MeetingInfo>> {
  return call(meetingInfoSchema, meetingPath(workspaceId, joinCode))
}

/** Asks to join: `joined` with the room's tokens, `waiting` until the session opens, `removed` or `ended`. */
export function joinMeeting(
  workspaceId: string,
  joinCode: string,
  guest: { name: string; email: string },
): Promise<ApiResult<JoinResult>> {
  return call(joinResultSchema, `${meetingPath(workspaceId, joinCode)}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(guest),
  })
}

/**
 * Tells the backend the guest left. `keepalive` lets the request outlive the
 * page, for a guest who closes the tab or reloads.
 */
export async function leaveMeeting(guestToken: string, { keepalive = false } = {}): Promise<void> {
  try {
    await fetch('/api/leave', { method: 'POST', keepalive, credentials: 'same-origin', headers: bearer(guestToken) })
  } catch {
    // Best effort: the backend also ends a guest's presence when the room reports them gone.
  }
}

/** The meeting chat, newest first; `before` is the previous page's `nextCursor`. */
export function listMessages(guestToken: string, before?: string | null): Promise<ApiResult<MessagePage>> {
  const query = new URLSearchParams({ limit: '50' })
  if (before) query.set('before', before)
  return call(messagePageSchema, `/messages?${query.toString()}`, { headers: bearer(guestToken) })
}

/** Posts a chat message; `htmlContent` when the guest formatted it. */
export function sendMessage(guestToken: string, content: string, htmlContent?: string): Promise<ApiResult<MeetingMessage>> {
  return call(messageSchema, '/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...bearer(guestToken) },
    body: JSON.stringify(htmlContent ? { content, htmlContent } : { content }),
  })
}
