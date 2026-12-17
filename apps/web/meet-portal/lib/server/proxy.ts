/**
 * `/api/*`: what the page's JavaScript calls. Each route is forwarded to the
 * backend's `/public/meet/*` (the guest routes) with the guest token the
 * browser sent. Only the routes the page uses are forwarded, with only the
 * query parameters they take; anything else is a 404 here, so the portal is
 * not an open relay to the backend. Writes from another site's page are
 * refused.
 */

import { backend } from '@/lib/server/runtime'

interface Route {
  method: 'GET' | 'POST'
  pattern: RegExp
  /** The query parameters passed on; every other one is dropped. */
  query?: readonly string[]
  /** The largest body taken. */
  maxBytes?: number
}

/** A workspace id or its identity provider's organization id. */
const WORKSPACE = '[A-Za-z0-9_-]{1,64}'
/** A meeting's join code, as the backend takes it (at most 50 characters, no spaces). */
const JOIN_CODE = '[A-Za-z0-9_.~-]{1,50}'

export const ROUTES: readonly Route[] = [
  { method: 'GET', pattern: new RegExp(`^/meetings/${WORKSPACE}/${JOIN_CODE}$`) },
  { method: 'POST', pattern: new RegExp(`^/meetings/${WORKSPACE}/${JOIN_CODE}/join$`), maxBytes: 4 * 1024 },
  { method: 'POST', pattern: /^\/leave$/, maxBytes: 1024 },
  { method: 'GET', pattern: /^\/messages$/, query: ['before', 'limit'] },
  // 4,000 characters of text and 20,000 of HTML, at up to four bytes each.
  { method: 'POST', pattern: /^\/messages$/, maxBytes: 128 * 1024 },
]

/** The route a request matches, or undefined. */
export function matchRoute(method: string, path: string): Route | undefined {
  return ROUTES.find((r) => r.method === method && r.pattern.test(path))
}

/** The query string passed on for a route: its own parameters, once each, nothing else. */
export function forwardedQuery(route: Route, search: URLSearchParams): string {
  const out = new URLSearchParams()
  for (const name of route.query ?? []) {
    const value = search.get(name)
    if (value !== null && value.length <= 200) out.set(name, value)
  }
  const query = out.toString()
  return query ? `?${query}` : ''
}

export function errorResponse(status: number, code: string, message: string): Response {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

/** Whether another site's page sent this request: it may not join or chat through a guest's browser. */
function isCrossSite(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site')
  return site === 'cross-site' || site === 'same-site'
}

/** What the backend needs from the browser: the token, the content type, the language, and the guest's address (for its rate limits). */
function forwardedHeaders(request: Request): Record<string, string> {
  const out: Record<string, string> = { Accept: 'application/json' }
  for (const [name, header] of [
    ['Authorization', 'authorization'],
    ['Content-Type', 'content-type'],
    ['Accept-Language', 'accept-language'],
    ['X-Forwarded-For', 'x-forwarded-for'],
  ] as const) {
    const value = request.headers.get(header)
    if (value) out[name] = value
  }
  return out
}

export async function proxyToMeetApi(request: Request, rest: string): Promise<Response> {
  const path = `/${rest.replace(/^\/+/, '')}`
  const method = request.method.toUpperCase()
  const route = matchRoute(method, path)
  if (!route) return errorResponse(404, 'NOT_FOUND', 'Not found')
  if (method !== 'GET' && isCrossSite(request)) return errorResponse(403, 'FORBIDDEN', 'Forbidden')

  let body: string | null = null
  if (method !== 'GET') {
    const limit = route.maxBytes ?? 1024
    const length = Number(request.headers.get('content-length') ?? '0')
    if (length > limit) return errorResponse(413, 'PAYLOAD_TOO_LARGE', 'The request is too large.')
    body = await request.text()
    if (new TextEncoder().encode(body).length > limit) return errorResponse(413, 'PAYLOAD_TOO_LARGE', 'The request is too large.')
  }

  let res: Response
  try {
    const { base, send } = backend()
    const query = forwardedQuery(route, new URL(request.url).searchParams)
    res = await send(`${base}${path}${query}`, {
      method,
      body: body || null,
      headers: forwardedHeaders(request),
      signal: AbortSignal.timeout(20_000),
    })
  } catch {
    return errorResponse(502, 'BAD_GATEWAY', 'The meeting service did not answer.')
  }

  // Pass the answer through; what a guest sees is theirs alone, so nothing keeps it.
  const headers = new Headers({
    'Content-Type': res.headers.get('content-type') ?? 'application/json',
    'Cache-Control': 'no-store',
  })
  const retry = res.headers.get('retry-after')
  if (retry) headers.set('Retry-After', retry)
  return new Response(res.body, { status: res.status, headers })
}
