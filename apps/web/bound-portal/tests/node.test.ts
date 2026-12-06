import { describe, expect, it } from 'vitest'
import { backendTarget, forwardHeaders, isProxiedPath, responseHeaders } from '../node/proxy.mjs'
import { contentSecurityPolicy, newNonce } from '../node/security.mjs'

describe('content security policy', () => {
  it('nonces are fresh', () => {
    const a: string = newNonce()
    expect(a).not.toBe(newNonce())
    expect(a).toMatch(/^[A-Za-z0-9+/=]{22,}$/)
  })
  it('allows only nonced scripts and styles, nothing inline', () => {
    const csp: string = contentSecurityPolicy('N0NCE')
    expect(csp).toContain("script-src 'nonce-N0NCE' 'strict-dynamic'")
    expect(csp).toContain("style-src 'self' 'nonce-N0NCE'")
    expect(csp).not.toContain('unsafe-inline')
    expect(csp).not.toContain('unsafe-eval')
    expect(csp).toContain("default-src 'none'")
    expect(csp).toContain("form-action 'self'")
    expect(csp).toContain("frame-ancestors 'none'")
  })
})

describe('proxy', () => {
  it('passes only /public/bound/ on', () => {
    expect(isProxiedPath('/public/bound/c/ws.x.y')).toBe(true)
    expect(isProxiedPath('/public/bound')).toBe(false)
    expect(isProxiedPath('/public/weldbooks/documents/x')).toBe(false)
    expect(isProxiedPath('/unsubscribe/x')).toBe(false)
  })

  it('sends a proxied request to the backend and no other host', () => {
    const backend = 'http://weldsuite-api:8080/ignored/path'
    const target = (path: string) => backendTarget(new URL(path, 'https://links.example.eu'), backend)?.href ?? null
    expect(target('/public/bound/c/ws.x.y?u=1')).toBe('http://weldsuite-api:8080/public/bound/c/ws.x.y?u=1')
    expect(target('/public/bound//evil.example/x')).toBe('http://weldsuite-api:8080/public/bound//evil.example/x')
    expect(backendTarget(new URL('https://links.example.eu//evil.example/public/bound/x'), backend)).toBeNull()
    expect(target('/unsubscribe/x')).toBeNull()
    expect(backendTarget(new URL('https://links.example.eu/public/bound/x'), 'not a url')).toBeNull()
  })

  it('keeps each path segment one segment, inside the prefix', () => {
    const backend = 'http://weldsuite-api:8080'
    const target = (path: string) => backendTarget(new URL(path, 'https://links.example.eu'), backend)?.href ?? null
    // An encoded slash, query mark or space stays encoded: still one segment.
    expect(target('/public/bound/a/x%2Fy%3Fz%20w')).toBe('http://weldsuite-api:8080/public/bound/a/x%2Fy%3Fz%20w')
    // Dot segments, however written, never climb out of /public/bound/.
    expect(target('/public/bound/%2e%2e/api/x')).toBeNull()
    expect(target('/public/bound/%252e%252e/x')).toBe('http://weldsuite-api:8080/public/bound/%252e%252e/x')
    // Broken percent-encoding goes no further.
    expect(target('/public/bound/c/x%ZZ')).toBeNull()
    expect(target('/public/bound/subscribe?')).toBe('http://weldsuite-api:8080/public/bound/subscribe')
  })

  it("keeps the ingress's X-Forwarded-For and drops hop-by-hop headers", () => {
    const headers = forwardHeaders(
      {
        host: 'links.example.eu',
        connection: 'keep-alive, x-private',
        'keep-alive': 'timeout=5',
        'x-private': 'drop me',
        'transfer-encoding': 'chunked',
        'x-forwarded-for': '203.0.113.9',
        'x-forwarded-proto': 'https',
        'user-agent': 'Mail/1.0',
      },
      { host: 'weldsuite:8789', remoteAddress: '10.0.0.2', proto: 'http', originalHost: 'links.example.eu' },
    )
    expect(headers).toEqual({
      host: 'weldsuite:8789',
      'x-forwarded-for': '203.0.113.9',
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'links.example.eu',
      'user-agent': 'Mail/1.0',
    })
  })

  it("names the socket's address when nothing is in front", () => {
    const headers = forwardHeaders({ host: 'localhost:3034' }, { host: 'localhost:8080', remoteAddress: '127.0.0.1', proto: 'http' })
    expect(headers['x-forwarded-for']).toBe('127.0.0.1')
    expect(headers['x-forwarded-proto']).toBe('http')
  })

  it("gives the backend's answer back without hop-by-hop headers", () => {
    expect(responseHeaders({ location: 'https://x.test', connection: 'close', 'content-type': 'image/gif' })).toEqual({
      location: 'https://x.test',
      'content-type': 'image/gif',
    })
  })
})
