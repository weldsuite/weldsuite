/**
 * `/api/*`: what the browser calls. Each route is forwarded to the backend's
 * `/public/present/*` with the audience or viewer token the browser sent.
 * Only the routes the pages use are forwarded; anything else is a 404 here,
 * so the portal is not an open relay to the backend.
 */

import { backend } from '@/lib/server/runtime'

interface Route {
  method: 'GET' | 'POST'
  pattern: RegExp
  /** Media is the one answer a browser may keep for a while. */
  media?: boolean
}

const ID = '[A-Za-z0-9_-]{1,64}'
const TOKEN = '[A-Za-z0-9_-]{1,200}'

export const ROUTES: readonly Route[] = [
  { method: 'POST', pattern: /^\/join$/ },
  { method: 'GET', pattern: new RegExp(`^/shows/${ID}/deck$`) },
  { method: 'POST', pattern: new RegExp(`^/shows/${ID}/votes$`) },
  { method: 'GET', pattern: new RegExp(`^/shows/${ID}/media/${ID}$`), media: true },
  { method: 'GET', pattern: new RegExp(`^/p/${TOKEN}$`) },
  { method: 'POST', pattern: new RegExp(`^/p/${TOKEN}/unlock$`) },
  { method: 'GET', pattern: new RegExp(`^/p/${TOKEN}/deck$`) },
  { method: 'GET', pattern: new RegExp(`^/p/${TOKEN}/media/${ID}$`), media: true },
]

const MAX_JSON_BYTES = 64 * 1024

/** The route a request matches, or undefined. */
export function matchRoute(method: string, path: string): Route | undefined {
  return ROUTES.find((r) => r.method === method && r.pattern.test(path))
}

export function errorResponse(status: number, code: string, message: string): Response {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

/** Whether a cross-site page sent this request: a third-party page may not vote or join through a visitor's browser. */
function isCrossSite(request: Request): boolean {
  return request.headers.get('sec-fetch-site') === 'cross-site'
}

/** What the backend needs from the browser: the token, the content type, and the visitor's address (for its rate limits). */
function forwardedHeaders(request: Request): Record<string, string> {
  const out: Record<string, string> = { Accept: 'application/json, */*' }
  const authorization = request.headers.get('authorization')
  if (authorization) out.Authorization = authorization
  const type = request.headers.get('content-type')
  if (type) out['Content-Type'] = type
  const forwarded = request.headers.get('x-forwarded-for')
  if (forwarded) out['X-Forwarded-For'] = forwarded
  return out
}

export async function proxyToPresentApi(request: Request, rest: string): Promise<Response> {
  const path = `/${rest.replace(/^\/+/, '')}`
  const method = request.method.toUpperCase()
  const route = matchRoute(method, path)
  if (!route) return errorResponse(404, 'NOT_FOUND', 'Not found')
  if (method !== 'GET' && isCrossSite(request)) return errorResponse(403, 'FORBIDDEN', 'Forbidden')

  let body: string | null = null
  if (method !== 'GET') {
    const length = Number(request.headers.get('content-length') ?? '0')
    if (length > MAX_JSON_BYTES) return errorResponse(413, 'PAYLOAD_TOO_LARGE', 'The request is too large.')
    body = await request.text()
    if (body.length > MAX_JSON_BYTES) return errorResponse(413, 'PAYLOAD_TOO_LARGE', 'The request is too large.')
  }

  let res: Response
  try {
    const { base, send } = backend()
    res = await send(`${base}${path}`, { method, body, headers: forwardedHeaders(request), signal: AbortSignal.timeout(20_000) })
  } catch {
    return errorResponse(502, 'BAD_GATEWAY', 'The presentation service did not answer.')
  }

  // Pass the answer through. A show's deck and a viewer's media belong to one audience member, so no shared cache keeps them.
  const headers = new Headers({
    'Content-Type': res.headers.get('content-type') ?? 'application/json',
    'Cache-Control': route.media && res.ok ? 'private, max-age=300' : 'no-store',
  })
  const retry = res.headers.get('retry-after')
  if (retry) headers.set('Retry-After', retry)
  return new Response(res.body, { status: res.status, headers })
}
