import { describe, expect, it } from 'vitest'
import { CHAT_SOCKET, PERMISSIONS_POLICY, REALTIMEKIT_ORIGINS, contentSecurityPolicy, forwardedFor, mediaOrigins, newNonce } from '../node/security.mjs'

describe('mediaOrigins', () => {
  it('takes each origin with its HTTPS or WebSocket twin', () => {
    expect(mediaOrigins('wss://livekit.example.org/rtc, https://turn.example.org:8443')).toEqual([
      'wss://livekit.example.org',
      'https://livekit.example.org',
      'https://turn.example.org:8443',
      'wss://turn.example.org:8443',
    ])
  })

  it("leaves out what is not a media origin, and falls back to RealtimeKit's", () => {
    expect(mediaOrigins('javascript:alert(1) ftp://x.test https://user:pw@x.test')).toEqual(REALTIMEKIT_ORIGINS)
    expect(mediaOrigins(undefined)).toEqual(REALTIMEKIT_ORIGINS)
    expect(mediaOrigins('  ')).toEqual(REALTIMEKIT_ORIGINS)
  })
})

describe('contentSecurityPolicy', () => {
  const policy = contentSecurityPolicy('abc', ['wss://livekit.example.org', 'https://livekit.example.org'])

  it('runs only nonced scripts and connects only to the page and the video provider', () => {
    expect(policy).toContain("script-src 'nonce-abc' 'strict-dynamic'")
    expect(policy).not.toMatch(/script-src[^;]*unsafe-inline/)
    expect(policy).toContain("connect-src 'self' wss://livekit.example.org https://livekit.example.org")
    expect(policy).toContain("default-src 'none'")
    expect(policy).toContain("frame-ancestors 'none'")
  })

  it('lets the camera preview and the room play local media', () => {
    expect(policy).toContain("media-src 'self' blob:")
    expect(policy).toContain("worker-src 'self' blob:")
    expect(policy).toMatch(/img-src [^;]*blob:/)
  })

  it('makes a fresh nonce each time', () => {
    expect(newNonce()).not.toBe(newNonce())
  })
})

describe('PERMISSIONS_POLICY', () => {
  it('allows the camera, microphone and screen sharing for the page only', () => {
    for (const feature of ['camera', 'microphone', 'display-capture']) expect(PERMISSIONS_POLICY).toContain(`${feature}=(self)`)
    expect(PERMISSIONS_POLICY).toContain('geolocation=()')
  })
})

describe('CHAT_SOCKET', () => {
  it("takes a meeting's chat socket and nothing else", () => {
    expect(CHAT_SOCKET.test('/ws/chat/meet_mtg_01H?guestUserId=guest%3Aa%40b.c&guestName=A')).toBe(true)
    expect(CHAT_SOCKET.test('/ws/chat/meet_mtg_01H')).toBe(true)
    expect(CHAT_SOCKET.test('/ws/chat/ch_123')).toBe(false)
    expect(CHAT_SOCKET.test('/ws/chat/meet_../admin')).toBe(false)
    expect(CHAT_SOCKET.test('/ws/show/abc')).toBe(false)
  })
})

describe('forwardedFor', () => {
  it("passes the ingress's list on as it came, so the backend still sees the guest as the last hop", () => {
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
