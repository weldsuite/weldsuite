/**
 * The page's calls, to its own `/api/*` (lib/server/proxy.ts passes them on
 * to the backend's `/public/booking/*`). Every answer is parsed against
 * lib/contract.ts; a call never throws: it answers `ok: false` with the
 * backend's error code, `NETWORK` when nothing answered, or `BAD_RESPONSE`.
 *
 * A booking's manage token travels in the `Authorization: Bearer` header,
 * never in a URL.
 */
import type { z } from 'zod'
import {
  bookingResultSchema,
  cancelResultSchema,
  errorEnvelopeSchema,
  manageViewSchema,
  pageInfoSchema,
  slotsSchema,
  type BookingResult,
  type CancelResult,
  type ManageView,
  type PageInfo,
  type Slot,
} from '@/lib/contract'

export interface ApiFailure {
  ok: false
  /** The HTTP status; 0 when nothing answered. */
  status: number
  /** The backend's error code (`SLOT_TAKEN`, `RATE_LIMITED`, …), `NETWORK` or `BAD_RESPONSE`. */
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

function pagePath(workspace: string, slug: string): string {
  return `/pages/${encodeURIComponent(workspace)}/${encodeURIComponent(slug)}`
}

function bookingPath(workspace: string, bookingId: string): string {
  return `/bookings/${encodeURIComponent(workspace)}/${encodeURIComponent(bookingId)}`
}

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` }
}

const JSON_HEADERS = { 'Content-Type': 'application/json' }

/** A booking page: what it shows and the rules the calendar greys days by. */
export function getPage(workspace: string, slug: string): Promise<ApiResult<PageInfo>> {
  return call(pageInfoSchema, pagePath(workspace, slug))
}

/**
 * The times of one day (a calendar date in the page's zone). While a booking
 * is being moved, pass it with its token: its own time then counts as free.
 */
export function getSlots(
  workspace: string,
  slug: string,
  date: string,
  moving?: { bookingId: string; token: string },
): Promise<ApiResult<Slot[]>> {
  const query = new URLSearchParams({ date })
  if (moving) query.set('booking', moving.bookingId)
  return call(slotsSchema, `${pagePath(workspace, slug)}/slots?${query.toString()}`, moving ? { headers: bearer(moving.token) } : {})
}

export interface NewBooking {
  bookerName: string
  bookerEmail: string
  startTime: string
  endTime: string
  answers?: Record<string, string>
  notes?: string
  guests?: Array<{ email: string }>
  /** The booker's IANA zone, for the times in the emails. */
  timezone: string
  /** The page's language, for the emails. */
  locale: string
}

export function createBooking(workspace: string, slug: string, booking: NewBooking): Promise<ApiResult<BookingResult>> {
  return call(bookingResultSchema, `${pagePath(workspace, slug)}/bookings`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(booking),
  })
}

/** An existing booking, opened with the token from its email. */
export function getBooking(workspace: string, bookingId: string, token: string): Promise<ApiResult<ManageView>> {
  return call(manageViewSchema, bookingPath(workspace, bookingId), { headers: bearer(token) })
}

export function cancelBooking(workspace: string, bookingId: string, token: string, reason?: string): Promise<ApiResult<CancelResult>> {
  return call(cancelResultSchema, `${bookingPath(workspace, bookingId)}/cancel`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, ...bearer(token) },
    body: JSON.stringify(reason ? { reason } : {}),
  })
}

export function rescheduleBooking(
  workspace: string,
  bookingId: string,
  token: string,
  time: { startTime: string; endTime: string },
): Promise<ApiResult<BookingResult>> {
  return call(bookingResultSchema, `${bookingPath(workspace, bookingId)}/reschedule`, {
    method: 'POST',
    headers: { ...JSON_HEADERS, ...bearer(token) },
    body: JSON.stringify(time),
  })
}
