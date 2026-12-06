// The link domain's backend routes, passed through to the WeldSuite server:
// clicks (/public/bound/c/…), opens (/o/…), RFC 8058 one-click unsubscribe and
// its GET (/l/…), the web view (/v/…), images (/a/…) and the signup endpoint.
// Only /public/bound/ goes through: the link domain answers for WeldBound and
// nothing else the server serves.
//
// X-Forwarded-For goes on as it came in (the ingress appended the reader's
// address; the server counts TRUSTED_PROXIES entries from the right), or as
// the socket's address when nothing is in front. The URL holds a token, so it
// is never logged.

import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'

export const PROXY_PREFIX = '/public/bound/'

const TIMEOUT_MS = 20_000

// RFC 9110 §7.6.1: these describe one connection, never the next hop.
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])

/** Whether a (normalized) path belongs to the backend. */
export function isProxiedPath(pathname) {
  return pathname.startsWith(PROXY_PREFIX)
}

/**
 * The headers to send on: the reader's, minus the hop-by-hop ones (and any the
 * Connection header names), with Host the backend's and the forwarding headers
 * the server reads.
 *
 * @param {import('node:http').IncomingHttpHeaders} incoming
 * @param {{ host: string, remoteAddress?: string, proto: 'http' | 'https', originalHost?: string }} hop
 */
export function forwardHeaders(incoming, hop) {
  const named = new Set(
    String(incoming.connection ?? '')
      .split(',')
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean),
  )
  /** @type {Record<string, string | string[]>} */
  const headers = {}
  for (const [name, value] of Object.entries(incoming)) {
    if (value === undefined) continue
    const lower = name.toLowerCase()
    if (HOP_BY_HOP.has(lower) || named.has(lower) || lower === 'host') continue
    headers[lower] = value
  }
  headers.host = hop.host
  if (!headers['x-forwarded-for'] && hop.remoteAddress) headers['x-forwarded-for'] = hop.remoteAddress
  if (!headers['x-forwarded-proto']) headers['x-forwarded-proto'] = hop.proto
  if (!headers['x-forwarded-host'] && hop.originalHost) headers['x-forwarded-host'] = hop.originalHost
  return headers
}

/** The response headers to give back: the backend's, minus the hop-by-hop ones. */
export function responseHeaders(incoming) {
  /** @type {Record<string, string | string[]>} */
  const headers = {}
  for (const [name, value] of Object.entries(incoming)) {
    if (value === undefined || HOP_BY_HOP.has(name.toLowerCase())) continue
    headers[name] = value
  }
  return headers
}

/**
 * The reader's path below the prefix, one segment at a time: decoded, refused
 * when it is `.` or `..`, and encoded again with `encodeURIComponent`. No
 * segment can then carry a `/`, `?` or `#`, or climb out of the prefix.
 * `null` when a segment is not valid percent-encoding.
 *
 * @param {string} pathname a proxied (normalized) path
 * @returns {string | null}
 */
function encodedRest(pathname) {
  const segments = []
  for (const raw of pathname.slice(PROXY_PREFIX.length).split('/')) {
    let segment
    try {
      segment = decodeURIComponent(raw)
    } catch {
      return null
    }
    if (segment === '.' || segment === '..') return null
    segments.push(encodeURIComponent(segment))
  }
  return segments.join('/')
}

/**
 * Where a proxied request goes: the backend's origin, the fixed prefix, the
 * reader's path segments (encoded again) and the query. The reader's part
 * comes after the prefix and can't name another host (a path starting `//`
 * would, with `new URL(path, base)`) or leave `/public/bound/`. `null` when
 * the path is not proxied or not valid, or the backend's URL is unusable.
 *
 * @param {URL} url the normalized request URL
 * @param {string} backend the backend's base URL
 * @returns {URL | null}
 */
export function backendTarget(url, backend) {
  if (!isProxiedPath(url.pathname)) return null
  let origin
  try {
    origin = new URL(backend).origin
  } catch {
    return null
  }
  if (origin === 'null') return null
  const rest = encodedRest(url.pathname)
  if (rest === null) return null
  const query = url.search ? `?${url.search.slice(1)}` : ''
  const target = new URL(`${origin}${PROXY_PREFIX}${rest}${query}`)
  return target.origin === origin && isProxiedPath(target.pathname) ? target : null
}

function failed(res, status, code, message) {
  if (res.headersSent) return res.destroy()
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify({ error: { code, message } }))
}

/**
 * Streams the request to the backend and its answer back. Redirects are passed
 * on, not followed (a click is the backend's 302).
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {URL} url the normalized request URL
 * @param {string | null} backend the backend's base URL
 */
export function proxyToBackend(req, res, url, backend) {
  const target = backend ? backendTarget(url, backend) : null
  if (!target) return failed(res, 503, 'UNAVAILABLE', 'The backend is not configured')
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest
  const upstream = send(target, {
    method: req.method,
    headers: forwardHeaders(req.headers, {
      host: target.host,
      remoteAddress: req.socket.remoteAddress,
      proto: url.protocol === 'https:' ? 'https' : 'http',
      originalHost: req.headers.host,
    }),
    timeout: TIMEOUT_MS,
  })
  upstream.on('response', (answer) => {
    res.writeHead(answer.statusCode ?? 502, responseHeaders(answer.headers))
    answer.pipe(res)
    answer.on('error', () => res.destroy())
  })
  upstream.on('timeout', () => upstream.destroy(new Error('backend timed out')))
  upstream.on('error', (error) => {
    // The error, never the URL: it holds a token.
    console.error('[bound-portal] proxy', error instanceof Error ? error.message : 'failed')
    failed(res, 502, 'BAD_GATEWAY', 'The backend did not answer')
  })
  // The reader went away: stop asking the backend.
  res.on('close', () => {
    if (!res.writableEnded) upstream.destroy()
  })
  req.pipe(upstream)
}
