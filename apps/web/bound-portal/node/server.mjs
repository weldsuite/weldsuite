// The bound portal's Node server, for its container on Kubernetes. It answers
// on the install's link domain (BOUND_LINK_DOMAIN): the recipient pages
// (unsubscribe, preferences, double opt-in confirmation) and, passed through
// to the backend, the tracking routes under /public/bound/ (node/proxy.mjs).
// `pnpm build` writes the app to dist/: dist/client (the browser's files) and
// dist/server/server.js (TanStack Start's fetch handler, every dependency
// bundled). This file serves both with Node's own http module, so the image
// needs nothing but Node and dist/ (distroless).
//
//   node node/server.mjs          PORT (3000), HOST (0.0.0.0)
//   BOUND_PORTAL_BACKEND_URL      the WeldSuite server, e.g. http://weldsuite.weldsuite.svc:8789
//
// GET /healthz answers without touching the app, for the probes. Every URL
// carries a recipient's token, so nothing here logs it.

import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isProxiedPath, proxyToBackend } from './proxy.mjs'
import { contentSecurityPolicy, newNonce } from './security.mjs'

const root = resolve(fileURLToPath(new URL('../dist', import.meta.url)))
const client = join(root, 'client')
const { default: app } = await import(pathToFileURL(join(root, 'server', 'server.js')).href)

const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

/** The backend's base URL without trailing slashes, or null. */
function backendBaseUrl() {
  const value = process.env.BOUND_PORTAL_BACKEND_URL?.trim()
  if (!value) return null
  let end = value.length
  while (end > 0 && value.charCodeAt(end - 1) === 47) end--
  return value.slice(0, end)
}

/** A file of the client build for this path, or null. */
async function clientFile(pathname) {
  let decoded
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return null
  }
  if (decoded.includes('\0')) return null
  const file = resolve(client, `.${decoded}`)
  if (!file.startsWith(client + sep)) return null
  const info = await stat(file).catch(() => null)
  return info?.isFile() ? { file, size: info.size } : null
}

function serveFile(req, res, pathname, { file, size }) {
  res.writeHead(200, {
    'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'content-length': size,
    // Vite names everything under /assets by its content.
    'cache-control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'x-robots-tag': 'noindex, nofollow',
  })
  if (req.method === 'HEAD') return res.end()
  createReadStream(file).pipe(res)
}

/** The URL the reader asked for (normalized: no `..` segments left), HTTPS when the ingress says so. */
function requestUrl(req) {
  const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'
  return new URL(req.url ?? '/', `${proto}://${req.headers.host ?? 'localhost'}`)
}

/** The reader's request as a fetch Request. */
function toRequest(req, url, nonce) {
  const headers = new Headers()
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue
    for (const one of Array.isArray(value) ? value : [value]) headers.append(name, one)
  }
  // Only this server decides the nonce: whatever the reader sent is replaced.
  headers.set('x-csp-nonce', nonce)
  // The app passes the reader's address on to the backend (consent records,
  // rate limits): the ingress's X-Forwarded-For, else the socket's.
  if (!headers.has('x-forwarded-for') && req.socket.remoteAddress) headers.set('x-forwarded-for', req.socket.remoteAddress)
  const controller = new AbortController()
  req.on('close', () => {
    if (!req.complete) controller.abort()
  })
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD'
  return new Request(url, {
    method: req.method,
    headers,
    body: hasBody ? Readable.toWeb(req) : undefined,
    duplex: hasBody ? 'half' : undefined,
    signal: controller.signal,
  })
}

async function send(res, response, head, nonce) {
  const headers = {}
  response.headers.forEach((value, name) => {
    if (name !== 'set-cookie') headers[name] = value
  })
  const cookies = response.headers.getSetCookie()
  if (cookies.length > 0) headers['set-cookie'] = cookies
  headers['content-security-policy'] = contentSecurityPolicy(nonce)
  res.writeHead(response.status, headers)
  if (head || !response.body) return res.end()
  const body = Readable.fromWeb(response.body)
  body.on('error', (error) => res.destroy(error))
  body.pipe(res)
}

const backend = backendBaseUrl()

const server = createServer(async (req, res) => {
  try {
    const url = requestUrl(req)
    const { pathname } = url
    if (pathname === '/healthz') {
      res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' })
      return res.end('ok')
    }
    if (isProxiedPath(pathname)) return proxyToBackend(req, res, url, backend)
    if (req.method === 'GET' || req.method === 'HEAD') {
      const file = pathname === '/' ? null : await clientFile(pathname)
      if (file) return serveFile(req, res, pathname, file)
    }
    const nonce = newNonce()
    await send(res, await app.fetch(toRequest(req, url, nonce), { context: { nonce } }), req.method === 'HEAD', nonce)
  } catch (error) {
    // The error, never the request: its URL holds a token.
    console.error('[bound-portal]', error instanceof Error ? error.message : 'request failed')
    if (res.headersSent) return res.destroy()
    res.writeHead(500, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } }))
  }
})

const { PORT = '3000', HOST = '0.0.0.0' } = process.env
const port = Number.parseInt(PORT, 10)
server.listen(port, HOST, () => {
  console.log(`[bound-portal] listening on ${port}`)
})

// Kubernetes sends SIGTERM, then waits terminationGracePeriodSeconds: finish
// the requests in flight, take no new ones.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 10_000).unref()
  })
}
