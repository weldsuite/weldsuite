// The meet portal's Node server, for its container on Kubernetes (ADR FE-017).
// `pnpm build:node` writes the app to dist/: dist/client (the browser's files)
// and dist/server/server.js (TanStack Start's fetch handler, every dependency
// bundled). This file serves both with Node's own http module, so the image
// needs nothing but Node and dist/ (distroless).
//
//   node node/server.mjs        PORT (3000), HOST (0.0.0.0)
//   MEET_PORTAL_BACKEND_URL     the WeldSuite server, e.g. http://weldsuite.weldsuite.svc:8789
//   MEET_PORTAL_MEDIA_ORIGINS   the video provider's origins, for the CSP (node/security.mjs)
//
// GET /healthz answers without touching the app, for the probes. The meeting
// chat socket (/ws/chat/meet_<meetingId>) is tunnelled to the backend as it
// is, so the browser stays on the portal's own origin. A meeting's URL holds
// its join code, so nothing here logs a URL.

import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { connect as netConnect } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import { extname, join, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { CHAT_SOCKET, PERMISSIONS_POLICY, contentSecurityPolicy, mediaOrigins, newNonce } from './security.mjs'

const root = resolve(fileURLToPath(new URL('../dist', import.meta.url)))
const client = join(root, 'client')
const { default: app } = await import(pathToFileURL(join(root, 'server', 'server.js')).href)
const media = mediaOrigins(process.env.MEET_PORTAL_MEDIA_ORIGINS)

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
  '.mp3': 'audio/mpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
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

/** The URL the guest asked for: HTTPS when the ingress says so. */
function requestUrl(req) {
  const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'
  return new URL(req.url ?? '/', `${proto}://${req.headers.host ?? 'localhost'}`)
}

/** The guest's request as a fetch Request. */
function toRequest(req, url, nonce) {
  const headers = new Headers()
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue
    for (const one of Array.isArray(value) ? value : [value]) headers.append(name, one)
  }
  // Only this server decides the nonce: whatever the guest sent is replaced.
  headers.set('x-csp-nonce', nonce)
  // The backend counts its rate limits per address: the ingress's list, then the peer.
  const forwarded = [req.headers['x-forwarded-for'], req.socket.remoteAddress].filter(Boolean).join(', ')
  if (forwarded) headers.set('x-forwarded-for', forwarded)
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
  headers['content-security-policy'] = contentSecurityPolicy(nonce, media)
  headers['permissions-policy'] = PERMISSIONS_POLICY
  res.writeHead(response.status, headers)
  if (head || !response.body) return res.end()
  const body = Readable.fromWeb(response.body)
  body.on('error', (error) => res.destroy(error))
  body.pipe(res)
}

const server = createServer(async (req, res) => {
  try {
    const url = requestUrl(req)
    const { pathname } = url
    if (pathname === '/healthz') {
      res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' })
      return res.end('ok')
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      const file = pathname === '/' ? null : await clientFile(pathname)
      if (file) return serveFile(req, res, pathname, file)
    }
    const nonce = newNonce()
    await send(res, await app.fetch(toRequest(req, url, nonce), { context: { nonce } }), req.method === 'HEAD', nonce)
  } catch (error) {
    // The error, never the request: its URL holds the meeting's join code.
    console.error('[meet-portal]', error instanceof Error ? error.message : 'request failed')
    if (res.headersSent) return res.destroy()
    res.writeHead(500, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } }))
  }
})

function refuse(socket, status, text) {
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
}

/** Whether a page on another site opened this socket: only the portal's own pages may. */
function crossSite(req) {
  const origin = req.headers.origin
  if (!origin) return false
  try {
    return new URL(origin).host !== req.headers.host
  } catch {
    return true
  }
}

/** Passes a WebSocket upgrade on to the backend and pipes the two sockets together. */
function tunnel(req, socket, head) {
  socket.on('error', () => socket.destroy())
  if (!CHAT_SOCKET.test(req.url ?? '')) return refuse(socket, 404, 'Not Found')
  if (crossSite(req)) return refuse(socket, 403, 'Forbidden')
  let backend
  try {
    backend = new URL(process.env.MEET_PORTAL_BACKEND_URL ?? '')
  } catch {
    return refuse(socket, 502, 'Bad Gateway')
  }
  const secure = backend.protocol === 'https:'
  const upstream = secure
    ? tlsConnect({ host: backend.hostname, port: Number(backend.port) || 443, servername: backend.hostname })
    : netConnect({ host: backend.hostname, port: Number(backend.port) || 80 })
  upstream.on('error', () => (socket.writable ? refuse(socket, 502, 'Bad Gateway') : socket.destroy()))
  upstream.on(secure ? 'secureConnect' : 'connect', () => {
    const lines = [`${req.method} ${req.url} HTTP/1.1`, `Host: ${backend.host}`]
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const name = req.rawHeaders[i]
      if (name.toLowerCase() === 'host' || name.toLowerCase() === 'x-forwarded-for') continue
      lines.push(`${name}: ${req.rawHeaders[i + 1]}`)
    }
    const forwarded = [req.headers['x-forwarded-for'], req.socket.remoteAddress].filter(Boolean).join(', ')
    if (forwarded) lines.push(`X-Forwarded-For: ${forwarded}`)
    upstream.write(`${lines.join('\r\n')}\r\n\r\n`)
    if (head.length > 0) upstream.write(head)
    upstream.pipe(socket)
    socket.pipe(upstream)
  })
  socket.on('close', () => upstream.destroy())
  upstream.on('close', () => socket.destroy())
}

server.on('upgrade', tunnel)

const { PORT = '3000', HOST = '0.0.0.0' } = process.env
const port = Number.parseInt(PORT, 10)
server.listen(port, HOST, () => {
  console.log(`[meet-portal] listening on ${port}`)
})

// Kubernetes sends SIGTERM, then waits terminationGracePeriodSeconds: finish
// the requests in flight, take no new ones.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 10_000).unref()
  })
}
