/**
 * What the pages call, through the portal's own `/api/*` (lib/server/proxy.ts),
 * which forwards to the backend's `/public/present/*`. The audience or viewer
 * token goes in the Authorization header; pictures are fetched the same way
 * and shown from object URLs (an `<image>` cannot send a header).
 */
import type { JoinShowResult, PublishedDeckInfo, UnlockPublicationResult, VoteInput } from '@weldsuite/app-api-client/schemas/presentations'
import type { PresentationSnapshot } from '@weldsuite/slides-engine'

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`${status} ${code}`)
  }
}

/** The audience snapshot of a deck, from a show or a publication. */
export interface AudienceDeck {
  revision: number
  presentation: PresentationSnapshot
  /** The media the deck shows; the pages find the pictures in the snapshot itself. */
  media?: unknown
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The answer's body: the standard `{ data }` envelope is opened, a bare body is taken as it is. */
export function unwrapData<T>(json: unknown): T {
  return (isRecord(json) && 'data' in json && json.data !== undefined ? json.data : json) as T
}

async function errorOf(res: Response): Promise<ApiError> {
  let code = 'ERROR'
  try {
    const json: unknown = await res.json()
    if (isRecord(json) && isRecord(json.error) && typeof json.error.code === 'string') code = json.error.code
  } catch {
    // No JSON body: the status says enough.
  }
  return new ApiError(res.status, code)
}

interface RequestOptions {
  method?: 'GET' | 'POST'
  token?: string | null
  body?: unknown
  signal?: AbortSignal
}

async function call(path: string, { method = 'GET', token, body, signal }: RequestOptions = {}): Promise<Response> {
  const headers: Record<string, string> = {}
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal, credentials: 'omit' })
  if (!res.ok) throw await errorOf(res)
  return res
}

async function json<T>(path: string, options?: RequestOptions): Promise<T> {
  return unwrapData<T>(await (await call(path, options)).json())
}

const seg = encodeURIComponent

export function joinShow(code: string): Promise<JoinShowResult> {
  return json('/join', { method: 'POST', body: { code } })
}

export function fetchShowDeck(showId: string, token: string, signal?: AbortSignal): Promise<AudienceDeck> {
  return json(`/shows/${seg(showId)}/deck`, { token, signal })
}

export async function fetchShowMedia(showId: string, token: string, fileId: string, signal?: AbortSignal): Promise<Blob> {
  return (await call(`/shows/${seg(showId)}/media/${seg(fileId)}`, { token, signal })).blob()
}

export async function sendVote(showId: string, token: string, vote: VoteInput): Promise<void> {
  await call(`/shows/${seg(showId)}/votes`, { method: 'POST', token, body: vote })
}

export function fetchPublication(token: string, signal?: AbortSignal): Promise<PublishedDeckInfo> {
  return json(`/p/${seg(token)}`, { signal })
}

export function unlockPublication(token: string, password: string): Promise<UnlockPublicationResult> {
  return json(`/p/${seg(token)}/unlock`, { method: 'POST', body: { password } })
}

/** `viewerToken` is the one `unlockPublication` gave; a link without a password needs none. */
export function fetchPublishedDeck(token: string, viewerToken: string | null, signal?: AbortSignal): Promise<AudienceDeck> {
  return json(`/p/${seg(token)}/deck`, { token: viewerToken, signal })
}

export async function fetchPublishedMedia(token: string, viewerToken: string | null, fileId: string, signal?: AbortSignal): Promise<Blob> {
  return (await call(`/p/${seg(token)}/media/${seg(fileId)}`, { token: viewerToken, signal })).blob()
}

/** The show socket on the portal's own origin (tunnelled to the backend by node/server.mjs). */
export function showSocketUrl(showId: string, token: string, location: Pick<Location, 'protocol' | 'host'>): string {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  return `${scheme}://${location.host}/ws/show/${seg(showId)}?token=${seg(token)}`
}
