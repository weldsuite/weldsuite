// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { RequestListener, Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * node/server.mjs as the container runs it, against a stand-in build: its
 * dist/ is a temporary folder (client files, and a server.js whose fetch
 * handler the test supplies), and the http server it creates is kept so the
 * test knows its port.
 */
const build = vi.hoisted(() => ({ root: '', server: null as Server | null }))

vi.mock('node:url', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:url')>()
  return {
    ...actual,
    fileURLToPath: (url: string | URL) => (String(url).endsWith('/booking-portal/dist') ? build.root : actual.fileURLToPath(url)),
  }
})

vi.mock('node:http', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:http')>()
  return {
    ...actual,
    createServer: (listener: RequestListener) => {
      build.server = actual.createServer(listener)
      return build.server
    },
  }
})

type AppFetch = (request: Request, options: { context: { nonce: string } }) => Response | Promise<Response>
const hook = globalThis as unknown as { bookingPortalTestApp?: AppFetch }

/** The app's answer by default: what it was asked, as JSON, with two cookies. */
const echo: AppFetch = async (request, options) => {
  const body = request.method === 'POST' ? await request.text() : null
  const seen = {
    url: request.url,
    method: request.method,
    nonce: request.headers.get('x-csp-nonce'),
    contextNonce: options.context.nonce,
    forwardedFor: request.headers.get('x-forwarded-for'),
    body,
  }
  return new Response(JSON.stringify(seen), {
    headers: [
      ['content-type', 'application/json'],
      ['set-cookie', 'a=1; Path=/'],
      ['set-cookie', 'b=2; Path=/'],
    ],
  })
}
const app = vi.fn<AppFetch>(echo)

let origin = ''
let port = 0
let signalHandlers: Array<(signal: NodeJS.Signals) => void> = []
const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

beforeAll(async () => {
  build.root = mkdtempSync(join(tmpdir(), 'booking-portal-dist-'))
  mkdirSync(join(build.root, 'client', 'assets'), { recursive: true })
  mkdirSync(join(build.root, 'server'))
  writeFileSync(join(build.root, 'client', 'assets', 'app-1234.js'), 'console.log("app")')
  writeFileSync(join(build.root, 'client', 'favicon.svg'), '<svg/>')
  writeFileSync(join(build.root, 'client', 'data.bin'), 'bytes')
  writeFileSync(join(build.root, 'secret.txt'), 'outside the client build')
  writeFileSync(
    join(build.root, 'server', 'server.js'),
    'export default { fetch: (request, options) => globalThis.bookingPortalTestApp(request, options) }\n',
  )
  hook.bookingPortalTestApp = app
  vi.stubEnv('PORT', '0')
  vi.stubEnv('HOST', '127.0.0.1')
  const before = new Set([...process.listeners('SIGTERM'), ...process.listeners('SIGINT')])
  await import('../node/server.mjs')
  signalHandlers = [...process.listeners('SIGTERM'), ...process.listeners('SIGINT')].filter((listener) => !before.has(listener))
  const server = build.server!
  if (!server.listening) await new Promise((resolve) => server.once('listening', resolve))
  port = (server.address() as AddressInfo).port
  origin = `http://127.0.0.1:${port}`
})

beforeEach(() => {
  app.mockImplementation(echo)
  error.mockClear()
})

afterAll(() => {
  build.server?.closeAllConnections()
  build.server?.close()
  for (const handler of signalHandlers) {
    process.removeListener('SIGTERM', handler)
    process.removeListener('SIGINT', handler)
  }
  rmSync(build.root, { recursive: true, force: true })
  delete hook.bookingPortalTestApp
  vi.unstubAllEnvs()
})



async function seen(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>
}

describe('the Node server', () => {
  it('answers the probes without the app', async () => {
    const response = await fetch(`${origin}/healthz`)
    expect([response.status, await response.text(), response.headers.get('cache-control')]).toEqual([200, 'ok', 'no-store'])
    expect(app).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith('[booking-portal] listening on 0')
  })

  it('serves the build, its hashed assets for good', async () => {
    const response = await fetch(`${origin}/assets/app-1234.js`)
    expect(await response.text()).toBe('console.log("app")')
    expect(Object.fromEntries(response.headers)).toMatchObject({
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'x-robots-tag': 'noindex, nofollow',
    })
    const icon = await fetch(`${origin}/favicon.svg`)
    expect([icon.headers.get('content-type'), icon.headers.get('cache-control')]).toEqual(['image/svg+xml', 'no-cache'])
    const bytes = await fetch(`${origin}/data.bin`)
    expect(bytes.headers.get('content-type')).toBe('application/octet-stream')
    const head = await fetch(`${origin}/favicon.svg`, { method: 'HEAD' })
    expect([head.status, head.headers.get('content-length'), await head.text()]).toEqual([200, '6', ''])
    expect(app).not.toHaveBeenCalled()
  })

  it('hands everything that is not a file of the build to the app', async () => {
    for (const path of ['/', '/assets', '/..%2Fsecret.txt', '/%E0%A4%A', '/a%00b.js', '/acme/intro']) {
      const response = await fetch(`${origin}${path}`)
      expect(await seen(response)).toMatchObject({ method: 'GET' })
    }
    expect(app).toHaveBeenCalledTimes(6)
  })

  it("puts this response's nonce in the request and the CSP, whatever the guest sent", async () => {
    const response = await fetch(`${origin}/acme/intro`, { headers: { 'x-csp-nonce': 'guessed' } })
    const body = await seen(response)
    expect(body.nonce).not.toBe('guessed')
    expect(body.contextNonce).toBe(body.nonce)
    const csp = response.headers.get('content-security-policy') ?? ''
    expect(csp).toContain(`'nonce-${String(body.nonce)}'`)
    expect(csp).toContain("connect-src 'self'")
    expect(response.headers.get('permissions-policy')).toContain('camera=()')
    expect(response.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/'])
  })

  it("passes the ingress's X-Forwarded-For on as it came, else the peer's address", async () => {
    const behind = await seen(await fetch(`${origin}/x`, { headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' } }))
    expect(behind.forwardedFor).toBe('203.0.113.9, 10.0.0.1')
    const direct = await seen(await fetch(`${origin}/x`))
    expect(String(direct.forwardedFor)).toMatch(/127\.0\.0\.1$/)
  })

  it('takes the scheme from the ingress', async () => {
    const https = await seen(await fetch(`${origin}/x?y=1`, { headers: { 'x-forwarded-proto': 'https' } }))
    expect(https.url).toBe(`https://127.0.0.1:${port}/x?y=1`)
    const http = await seen(await fetch(`${origin}/x`, { headers: { 'x-forwarded-proto': 'ftp' } }))
    expect(http.url).toBe(`http://127.0.0.1:${port}/x`)
  })

  it('streams a body to the app, and answers HEAD without one', async () => {
    const posted = await seen(await fetch(`${origin}/api/pages/acme/intro/bookings`, { method: 'POST', body: 'hello' }))
    expect([posted.method, posted.body]).toEqual(['POST', 'hello'])
    const head = await fetch(`${origin}/acme/intro`, { method: 'HEAD' })
    expect([head.status, head.headers.get('content-type'), await head.text()]).toEqual([200, 'application/json', ''])
  })

  it('passes an empty answer on', async () => {
    app.mockImplementation(() => new Response(null, { status: 204 }))
    const response = await fetch(`${origin}/x`)
    expect([response.status, await response.text()]).toEqual([204, ''])
  })

  it("answers 500 when the app fails, and logs the error but never the URL", async () => {
    app.mockImplementation(() => {
      throw new Error('render failed')
    })
    const response = await fetch(`${origin}/acme/secret-page`)
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } })
    expect(error).toHaveBeenCalledWith('[booking-portal]', 'render failed')
    app.mockRejectedValueOnce('plain')
    await fetch(`${origin}/x`)
    expect(error).toHaveBeenLastCalledWith('[booking-portal]', 'request failed')
    expect(JSON.stringify(error.mock.calls)).not.toContain('secret-code')
  })

  it('cuts the response off when its body fails half way', async () => {
    app.mockImplementation(() => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('partial'))
          setTimeout(() => controller.error(new Error('broken')), 10)
        },
      })
      return new Response(body)
    })
    const response = await fetch(`${origin}/x`)
    await expect(response.text()).rejects.toThrow()
  })
})

describe('shutting down', () => {
  it('finishes the requests in flight and exits on SIGTERM', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    try {
      const sigterm = signalHandlers[0]!
      build.server!.closeAllConnections()
      sigterm('SIGTERM')
      await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0))
      expect(build.server!.listening).toBe(false)
    } finally {
      vi.useRealTimers()
      exit.mockRestore()
    }
  })
})
