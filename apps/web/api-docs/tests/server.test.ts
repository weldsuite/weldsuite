import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { byteRange, createHandler, encodingFor } from '../node/handler.mjs'

describe('encodingFor', () => {
  it('prefers brotli, then gzip, for text files', () => {
    expect(encodingFor('gzip, deflate, br', '.js')).toEqual({
      name: 'br',
      suffix: '.br',
    })
    expect(encodingFor('gzip', '.css')).toEqual({ name: 'gzip', suffix: '.gz' })
    expect(encodingFor('br;q=0, gzip', '.html')).toEqual({
      name: 'gzip',
      suffix: '.gz',
    })
    expect(encodingFor('*', '.svg')).toEqual({ name: 'br', suffix: '.br' })
  })

  it('sends images, videos and unencoded requests as they are', () => {
    expect(encodingFor('br, gzip', '.png')).toBeNull()
    expect(encodingFor('br, gzip', '.mp4')).toBeNull()
    expect(encodingFor(undefined, '.js')).toBeNull()
    expect(encodingFor('identity', '.js')).toBeNull()
  })
})

describe('byteRange', () => {
  it('reads one range of a file', () => {
    expect(byteRange('bytes=0-99', 1000)).toEqual({
      status: 206,
      start: 0,
      end: 99,
    })
    expect(byteRange('bytes=900-', 1000)).toEqual({
      status: 206,
      start: 900,
      end: 999,
    })
    expect(byteRange('bytes=-100', 1000)).toEqual({
      status: 206,
      start: 900,
      end: 999,
    })
    expect(byteRange('bytes=500-5000', 1000)).toEqual({
      status: 206,
      start: 500,
      end: 999,
    })
  })

  it('sends the whole file for no range or one it does not handle', () => {
    expect(byteRange(undefined, 1000)).toEqual({ status: 200 })
    expect(byteRange('bytes=0-1, 5-6', 1000)).toEqual({ status: 200 })
    expect(byteRange('items=0-1', 1000)).toEqual({ status: 200 })
    expect(byteRange('bytes=-', 1000)).toEqual({ status: 200 })
    expect(byteRange('bytes=9-3', 1000)).toEqual({ status: 200 })
  })

  it('refuses a range past the end', () => {
    expect(byteRange('bytes=1000-', 1000)).toEqual({ status: 416 })
    expect(byteRange('bytes=-0', 1000)).toEqual({ status: 416 })
  })
})

describe('the server', () => {
  const client = mkdtempSync(join(tmpdir(), 'api-docs-client-'))
  const pages: Array<string> = []
  const app = {
    fetch: vi.fn(async (request: Request) => {
      const { pathname } = new URL(request.url)
      pages.push(pathname)
      if (pathname === '/broken') throw new Error('render failed')
      if (pathname === '/people') {
        return new Response('<h1>WeldHost</h1>', {
          headers: { 'content-type': 'text/html', 'set-cookie': 'a=1' },
        })
      }
      return new Response('not found', { status: 404 })
    }),
  }
  let server: Server
  let base = ''

  beforeAll(async () => {
    mkdirSync(join(client, 'assets'))
    mkdirSync(join(client, 'videos'))
    writeFileSync(join(client, 'assets', 'app.js'), 'console.log("hello")')
    writeFileSync(join(client, 'assets', 'app.js.br'), 'brotli bytes')
    writeFileSync(join(client, 'videos', 'guide.mp4'), Buffer.alloc(50, 1))
    writeFileSync(join(client, 'icon.svg'), '<svg/>')
    server = createServer(createHandler({ app, client }))
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    await new Promise((done) => server.close(done))
    rmSync(client, { recursive: true, force: true })
  })

  it('answers the probes without the app', async () => {
    const response = await fetch(`${base}/healthz`)
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('ok')
    expect(pages).not.toContain('/healthz')
  })

  it('takes only GET and HEAD', async () => {
    const response = await fetch(`${base}/people`, {
      method: 'POST',
      body: 'x',
    })
    expect(response.status).toBe(405)
    expect(response.headers.get('allow')).toBe('GET, HEAD')
  })

  it('sends a built file, brotli when the browser takes it, cached for good', async () => {
    const plain = await fetch(`${base}/assets/app.js`, {
      headers: { 'accept-encoding': 'identity' },
    })
    expect(await plain.text()).toBe('console.log("hello")')
    expect(plain.headers.get('cache-control')).toBe(
      'public, max-age=31536000, immutable',
    )
    expect(plain.headers.get('content-type')).toBe(
      'text/javascript; charset=utf-8',
    )

    const raw = await rawGet('/assets/app.js', { 'accept-encoding': 'br' })
    expect(raw.headers['content-encoding']).toBe('br')
    expect(raw.body).toBe('brotli bytes')
  })

  it('sends a public file for an hour, and the video in ranges', async () => {
    const icon = await fetch(`${base}/icon.svg`)
    expect(icon.headers.get('cache-control')).toBe('public, max-age=3600')

    const part = await fetch(`${base}/videos/guide.mp4`, {
      headers: { range: 'bytes=0-9' },
    })
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe('bytes 0-9/50')
    expect((await part.arrayBuffer()).byteLength).toBe(10)

    const past = await fetch(`${base}/videos/guide.mp4`, {
      headers: { range: 'bytes=99-' },
    })
    expect(past.status).toBe(416)
    expect(past.headers.get('content-range')).toBe('bytes */50')

    const head = await fetch(`${base}/videos/guide.mp4`, { method: 'HEAD' })
    expect(head.headers.get('content-length')).toBe('50')
    expect(head.headers.get('accept-ranges')).toBe('bytes')
  })

  it('renders pages with the app, checked again on every visit', async () => {
    const page = await fetch(`${base}/people`)
    expect(await page.text()).toBe('<h1>WeldHost</h1>')
    expect(page.headers.get('cache-control')).toBe('no-cache')
    expect(page.headers.get('set-cookie')).toBe('a=1')
    expect(page.headers.get('x-content-type-options')).toBe('nosniff')

    const missing = await fetch(`${base}/nope`)
    expect(missing.status).toBe(404)
    expect(missing.headers.get('cache-control')).toBe('no-store')

    const head = await fetch(`${base}/people`, { method: 'HEAD' })
    expect(head.status).toBe(200)
  })

  it('keeps a path that starts with // on this host, dot segments too', async () => {
    for (const path of [
      '//evil.com/people',
      '/.//evil.com/people',
      '/..//evil.com/people',
    ]) {
      const raw = await rawGet(path, {})
      // No redirect of its own: Start sends such a path on to /evil.com/…, on this host.
      expect(raw.headers.location, path).toBeUndefined()
      const seen = app.fetch.mock.calls.at(-1)?.[0] as Request
      expect(new URL(seen.url).host, path).toBe(new URL(base).host)
    }
  })

  it('never serves a file outside the build', async () => {
    const response = await fetch(`${base}/%2e%2e/secret`)
    expect(response.status).toBe(404)
    const broken = await fetch(`${base}/%E0%A4%A`)
    expect(broken.status).toBe(404)
  })

  it('answers 500 when rendering fails', async () => {
    const errors = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined)
    const response = await fetch(`${base}/broken`)
    expect(response.status).toBe(500)
    expect(errors).toHaveBeenCalledWith('[api-docs]', 'render failed')
    errors.mockRestore()
  })

  /** A GET with headers fetch would change (Accept-Encoding), body as text. */
  function rawGet(path: string, headers: Record<string, string>) {
    return new Promise<{
      headers: Record<string, string | string[] | undefined>
      body: string
    }>((done, fail) => {
      import('node:http').then(({ get }) => {
        get(`${base}${path}`, { headers }, (res) => {
          let body = ''
          res.setEncoding('utf8')
          res.on('data', (chunk: string) => (body += chunk))
          res.on('end', () => done({ headers: res.headers, body }))
        }).on('error', fail)
      }, fail)
    })
  }
})
