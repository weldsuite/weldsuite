// The API docs' request handling, for ./server.mjs (and its tests, which
// give it a fake app and a folder of files instead of a build). A copy of the
// help site's (apps/web/docs/node/handler.mjs): keep the two in step.
//
// GET /healthz answers without touching the app, for the probes. A file of
// the client build is sent as it is, or its .br or .gz (the image build
// writes them, rust/docker/precompress.mjs) when the browser takes one, and
// in byte ranges when asked. Every other GET is a page, rendered by Start,
// which also sends /people/ on to /people.

import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'

const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.mjs': 'text/javascript; charset=utf-8',
  '.mp4': 'video/mp4',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webm': 'video/webm',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

// The text files the image build compresses (rust/docker/precompress.mjs).
const COMPRESSIBLE = new Set(['.css', '.html', '.js', '.json', '.map', '.mjs', '.svg', '.txt', '.webmanifest', '.xml'])

const COMMON_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
}

/**
 * The precompressed variant to send for a file, from the request's
 * Accept-Encoding: brotli first, then gzip, or null (send the file itself).
 * A coding the browser gives q=0 is refused.
 */
export function encodingFor(acceptEncoding, extension) {
  if (!acceptEncoding || !COMPRESSIBLE.has(extension.toLowerCase())) return null
  const accepted = new Map()
  for (const part of String(acceptEncoding).split(',')) {
    const [name = '', ...params] = part.trim().toLowerCase().split(';')
    const q = params.map((param) => param.trim()).find((param) => param.startsWith('q='))
    accepted.set(name.trim(), q ? Number.parseFloat(q.slice(2)) : 1)
  }
  const takes = (name) => (accepted.get(name) ?? accepted.get('*') ?? 0) > 0
  if (takes('br')) return { name: 'br', suffix: '.br' }
  if (takes('gzip')) return { name: 'gzip', suffix: '.gz' }
  return null
}

/**
 * What a Range header asks of a file of `size` bytes: { status: 206, start,
 * end } for one range (inclusive, as createReadStream takes it), { status:
 * 416 } for one past the end, else { status: 200 }, the whole file (no
 * header, several ranges, or one it can't read).
 */
export function byteRange(header, size) {
  const whole = { status: 200 }
  if (typeof header !== 'string') return whole
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) return whole
  const [, from = '', to = ''] = match
  if (from === '' && to === '') return whole
  if (from === '') {
    // The last N bytes.
    const length = Number.parseInt(to, 10)
    if (length === 0) return { status: 416 }
    return { status: 206, start: Math.max(size - length, 0), end: size - 1 }
  }
  const start = Number.parseInt(from, 10)
  if (start >= size) return { status: 416 }
  const end = to === '' ? size - 1 : Math.min(Number.parseInt(to, 10), size - 1)
  if (end < start) return whole
  return { status: 206, start, end }
}

/**
 * The URL the reader asked for: HTTPS when the ingress says so. The path is
 * appended, not resolved against the origin: resolved, `//evil.com/` would
 * be another host.
 */
function requestUrl(req) {
  const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'
  const path = req.url?.startsWith('/') ? req.url : '/'
  return new URL(`${proto}://${req.headers.host ?? 'localhost'}${path}`)
}

/** The reader's request as a fetch Request (pages are GETs: no body). */
function toRequest(req, url) {
  const headers = new Headers()
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue
    for (const one of Array.isArray(value) ? value : [value]) headers.append(name, one)
  }
  const controller = new AbortController()
  req.on('close', () => {
    if (!req.complete) controller.abort()
  })
  return new Request(url, { method: req.method, headers, signal: controller.signal })
}

async function sendPage(res, response, head) {
  const headers = { ...COMMON_HEADERS }
  response.headers.forEach((value, name) => {
    if (name !== 'set-cookie') headers[name] = value
  })
  const cookies = response.headers.getSetCookie()
  if (cookies.length > 0) headers['set-cookie'] = cookies
  // A page names the build's script and page chunks by their hashes, and a
  // new image has only its own: a browser that kept the page would ask the
  // new pods for chunks they don't have. So pages are checked every time.
  if (!response.headers.has('cache-control')) {
    headers['cache-control'] = response.ok ? 'no-cache' : 'no-store'
  }
  res.writeHead(response.status, headers)
  if (head || !response.body) return res.end()
  const body = Readable.fromWeb(response.body)
  body.on('error', (error) => res.destroy(error))
  body.pipe(res)
}

/** Sends a file of the client build: its precompressed variant, a byte range or all of it. */
async function serveFile(req, res, pathname, { file, size }) {
  const head = req.method === 'HEAD'
  const headers = {
    ...COMMON_HEADERS,
    'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    // Vite names everything under /assets by its content; images and
    // videos keep their names, so they are checked again after an hour.
    'cache-control': pathname.startsWith('/assets/')
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=3600',
    vary: 'accept-encoding',
  }

  const encoding = encodingFor(req.headers['accept-encoding'], extname(file))
  const variant = encoding && (await stat(`${file}${encoding.suffix}`).catch(() => null))
  if (variant?.isFile()) {
    res.writeHead(200, { ...headers, 'content-encoding': encoding.name, 'content-length': variant.size })
    return head ? res.end() : createReadStream(`${file}${encoding.suffix}`).pipe(res)
  }

  headers['accept-ranges'] = 'bytes'
  const range = byteRange(req.headers.range, size)
  if (range.status === 416) {
    res.writeHead(416, { ...headers, 'content-range': `bytes */${size}` })
    return res.end()
  }
  if (range.status === 206) {
    res.writeHead(206, {
      ...headers,
      'content-range': `bytes ${range.start}-${range.end}/${size}`,
      'content-length': range.end - range.start + 1,
    })
    return head ? res.end() : createReadStream(file, { start: range.start, end: range.end }).pipe(res)
  }
  res.writeHead(200, { ...headers, 'content-length': size })
  return head ? res.end() : createReadStream(file).pipe(res)
}

/**
 * The server's request listener: `client` is the folder of the browser's
 * files (dist/client), `app` TanStack Start's fetch handler.
 */
export function createHandler({ app, client }) {
  const root = resolve(client)

  /** A file of the client build for this path, or null. */
  async function clientFile(pathname) {
    let decoded
    try {
      decoded = decodeURIComponent(pathname)
    } catch {
      return null
    }
    if (decoded.includes('\0')) return null
    const file = resolve(root, `.${decoded}`)
    if (!file.startsWith(root + sep)) return null
    const info = await stat(file).catch(() => null)
    return info?.isFile() ? { file, size: info.size } : null
  }

  return async function handle(req, res) {
    try {
      const url = requestUrl(req)
      const { pathname } = url
      if (pathname === '/healthz') {
        res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' })
        return res.end('ok')
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { ...COMMON_HEADERS, allow: 'GET, HEAD', 'cache-control': 'no-store' })
        return res.end()
      }
      const file = pathname === '/' ? null : await clientFile(pathname)
      if (file) return await serveFile(req, res, pathname, file)
      return await sendPage(res, await app.fetch(toRequest(req, url)), req.method === 'HEAD')
    } catch (error) {
      console.error('[api-docs]', error instanceof Error ? error.message : 'request failed')
      if (res.headersSent) return res.destroy()
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
      return res.end('Something went wrong')
    }
  }
}
