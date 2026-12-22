import { describe, expect, it } from 'vitest'
import { PERMISSIONS_POLICY, contentSecurityPolicy, forwardedFor, newNonce } from '../node/security.mjs'

describe('contentSecurityPolicy', () => {
  const policy = contentSecurityPolicy('abc')

  it('runs only nonced scripts and connects only to the page itself', () => {
    expect(policy).toContain("script-src 'nonce-abc' 'strict-dynamic'")
    expect(policy).not.toMatch(/script-src[^;]*unsafe-inline/)
    expect(policy).toContain("connect-src 'self'")
    expect(policy).toContain("default-src 'none'")
    expect(policy).toContain("frame-ancestors 'none'")
  })

  it("lets the page show the workspace's logo", () => {
    expect(policy).toMatch(/img-src [^;]*https:/)
  })

  it('makes a fresh nonce each time', () => {
    expect(newNonce()).not.toBe(newNonce())
  })
})

describe('PERMISSIONS_POLICY', () => {
  it('denies the sensors', () => {
    for (const feature of ['camera', 'microphone', 'geolocation']) expect(PERMISSIONS_POLICY).toContain(`${feature}=()`)
  })
})

describe('forwardedFor', () => {
  it("passes the ingress's list on as it came, so the backend still sees the booker as the last hop", () => {
    expect(forwardedFor('203.0.113.9', '10.42.0.7')).toBe('203.0.113.9')
    expect(forwardedFor('198.51.100.1, 203.0.113.9', '10.42.0.7')).toBe('198.51.100.1, 203.0.113.9')
    expect(forwardedFor(['198.51.100.1', '203.0.113.9'], '10.42.0.7')).toBe('198.51.100.1, 203.0.113.9')
  })

  it('falls back to the peer only without a header', () => {
    expect(forwardedFor(undefined, '10.42.0.7')).toBe('10.42.0.7')
    expect(forwardedFor('', '10.42.0.7')).toBe('10.42.0.7')
    expect(forwardedFor(undefined, undefined)).toBe('')
  })
})
