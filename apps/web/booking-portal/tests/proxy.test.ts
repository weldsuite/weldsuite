import { afterEach, describe, expect, it, vi } from 'vitest'
import { forwardedQuery, matchRoute, proxyToBookingApi } from '@/lib/server/proxy'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

function backendAnswering(status = 200, body: unknown = { data: { ok: true } }) {
  const calls: Array<{ url: string; init: RequestInit }> = []
  vi.stubEnv('BOOKING_PORTAL_BACKEND_URL', 'http://backend.test/')
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'retry-after': '30', 'set-cookie': 'x=1' } })
    }),
  )
  return calls
}

describe('the allow-list', () => {
  it('lets the six booking routes through', () => {
    expect(matchRoute('GET', '/pages/acme/intro-call')).toBeDefined()
    expect(matchRoute('GET', '/pages/ws_1/intro.call/slots')).toBeDefined()
    expect(matchRoute('POST', '/pages/acme/intro/bookings')).toBeDefined()
    expect(matchRoute('GET', '/bookings/acme/bk_123')).toBeDefined()
    expect(matchRoute('POST', '/bookings/acme/bk_123/cancel')).toBeDefined()
    expect(matchRoute('POST', '/bookings/acme/bk_123/reschedule')).toBeDefined()
  })

  it('refuses everything else', () => {
    expect(matchRoute('POST', '/pages/acme/intro')).toBeUndefined()
    expect(matchRoute('GET', '/pages/acme/intro/bookings')).toBeUndefined()
    expect(matchRoute('GET', '/bookings/acme/bk_1/cancel')).toBeUndefined()
    expect(matchRoute('DELETE', '/bookings/acme/bk_1')).toBeUndefined()
    expect(matchRoute('GET', '/pages/acme/../../internal')).toBeUndefined()
    expect(matchRoute('GET', '/pages/acme/..')).toBeUndefined()
    expect(matchRoute('GET', '/pages/ac me/intro')).toBeUndefined()
    expect(matchRoute('GET', `/pages/acme/${'a'.repeat(101)}`)).toBeUndefined()
    expect(matchRoute('GET', '/sessions')).toBeUndefined()
  })

  it('passes on only the query parameters a route takes', () => {
    const slots = matchRoute('GET', '/pages/acme/intro/slots')!
    expect(forwardedQuery(slots, new URLSearchParams('date=2026-12-24&booking=bk_1&workspace=other'))).toBe('?date=2026-12-24&booking=bk_1')
    expect(forwardedQuery(matchRoute('GET', '/pages/acme/intro')!, new URLSearchParams('x=1'))).toBe('')
  })
})

describe('proxyToBookingApi', () => {
  it('forwards to /public/booking with the token, language and address, and passes the answer back', async () => {
    const calls = backendAnswering(429, { error: { code: 'RATE_LIMITED', message: 'Slow down' } })
    const res = await proxyToBookingApi(
      new Request('http://book.test/api/pages/acme/intro/slots?date=2026-12-24&secret=1', {
        headers: { authorization: 'Bearer t', 'accept-language': 'nl', 'x-forwarded-for': '203.0.113.9', cookie: 'a=b' },
      }),
      'pages/acme/intro/slots',
    )
    expect(calls[0]!.url).toBe('http://backend.test/public/booking/pages/acme/intro/slots?date=2026-12-24')
    expect(calls[0]!.init.headers).toEqual({
      Accept: 'application/json',
      Authorization: 'Bearer t',
      'Accept-Language': 'nl',
      'X-Forwarded-For': '203.0.113.9',
    })
    expect(res.status).toBe(429)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('retry-after')).toBe('30')
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  it('answers 404 for a route it does not know, without calling the backend', async () => {
    const calls = backendAnswering()
    const res = await proxyToBookingApi(new Request('http://book.test/api/admin', { method: 'POST' }), 'admin')
    expect(res.status).toBe(404)
    expect(calls).toHaveLength(0)
  })

  it('refuses a write another site sent', async () => {
    const calls = backendAnswering()
    const res = await proxyToBookingApi(
      new Request('http://book.test/api/bookings/acme/bk_1/cancel', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } }),
      'bookings/acme/bk_1/cancel',
    )
    expect(res.status).toBe(403)
    expect(calls).toHaveLength(0)
  })

  it('refuses a body over the route limit', async () => {
    const calls = backendAnswering()
    const res = await proxyToBookingApi(
      new Request('http://book.test/api/bookings/acme/bk_1/reschedule', { method: 'POST', body: JSON.stringify({ startTime: 'x'.repeat(5000) }) }),
      'bookings/acme/bk_1/reschedule',
    )
    expect(res.status).toBe(413)
    expect(calls).toHaveLength(0)
  })

  it('sends a booking body on', async () => {
    const calls = backendAnswering(201, { data: { bookingId: 'bk_1' } })
    const body = JSON.stringify({ bookerName: 'Ada', bookerEmail: 'ada@example.org' })
    const res = await proxyToBookingApi(
      new Request('http://book.test/api/pages/acme/intro/bookings', { method: 'POST', body, headers: { 'content-type': 'application/json' } }),
      'pages/acme/intro/bookings',
    )
    expect(res.status).toBe(201)
    expect(calls[0]!.init.method).toBe('POST')
    expect(String(calls[0]!.init.body)).toBe(body)
  })

  it('answers 502 when the backend does not answer or is not configured', async () => {
    vi.stubEnv('BOOKING_PORTAL_BACKEND_URL', '')
    const res = await proxyToBookingApi(new Request('http://book.test/api/pages/acme/intro'), 'pages/acme/intro')
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: { code: 'BAD_GATEWAY', message: 'The booking service did not answer.' } })
  })
})
