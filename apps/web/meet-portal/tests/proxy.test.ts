import { afterEach, describe, expect, it, vi } from 'vitest'
import { forwardedQuery, matchRoute, proxyToMeetApi } from '@/lib/server/proxy'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

function backendAnswering(status = 200, body: unknown = { data: { ok: true } }) {
  const calls: Array<{ url: string; init: RequestInit }> = []
  vi.stubEnv('MEET_PORTAL_BACKEND_URL', 'http://backend.test/')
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
  it('lets the guest routes through', () => {
    expect(matchRoute('GET', '/meetings/ws_123/abc-defg-hij')).toBeDefined()
    expect(matchRoute('POST', '/meetings/org_42/abc-defg-hij/join')).toBeDefined()
    expect(matchRoute('POST', '/leave')).toBeDefined()
    expect(matchRoute('GET', '/messages')).toBeDefined()
    expect(matchRoute('POST', '/messages')).toBeDefined()
  })

  it('refuses everything else', () => {
    expect(matchRoute('POST', '/meetings/ws_123/abc')).toBeUndefined()
    expect(matchRoute('GET', '/meetings/ws_123/abc/join')).toBeUndefined()
    expect(matchRoute('GET', '/leave')).toBeUndefined()
    expect(matchRoute('GET', '/meetings/ws_123/../../internal')).toBeUndefined()
    expect(matchRoute('GET', '/meetings/ws 1/abc')).toBeUndefined()
    expect(matchRoute('GET', `/meetings/ws_1/${'a'.repeat(51)}`)).toBeUndefined()
    expect(matchRoute('DELETE', '/messages')).toBeUndefined()
    expect(matchRoute('GET', '/sessions')).toBeUndefined()
  })

  it('passes on only the query parameters a route takes', () => {
    const route = matchRoute('GET', '/messages')!
    expect(forwardedQuery(route, new URLSearchParams('limit=20&before=c1&workspace=other'))).toBe('?before=c1&limit=20')
    expect(forwardedQuery(matchRoute('POST', '/leave')!, new URLSearchParams('x=1'))).toBe('')
  })
})

describe('proxyToMeetApi', () => {
  it('forwards to /public/meet with the token, language and address, and passes the answer back', async () => {
    const calls = backendAnswering(429, { error: { code: 'RATE_LIMITED', message: 'Slow down' } })
    const res = await proxyToMeetApi(
      new Request('http://meet.test/api/messages?limit=5&secret=1', {
        headers: { authorization: 'Bearer t', 'accept-language': 'nl', 'x-forwarded-for': '203.0.113.9', cookie: 'a=b' },
      }),
      'messages',
    )
    expect(calls[0]!.url).toBe('http://backend.test/public/meet/messages?limit=5')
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
    const res = await proxyToMeetApi(new Request('http://meet.test/api/admin', { method: 'POST' }), 'admin')
    expect(res.status).toBe(404)
    expect(calls).toHaveLength(0)
  })

  it('refuses a write another site sent', async () => {
    const calls = backendAnswering()
    const res = await proxyToMeetApi(
      new Request('http://meet.test/api/leave', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } }),
      'leave',
    )
    expect(res.status).toBe(403)
    expect(calls).toHaveLength(0)
  })

  it('refuses a body over the route limit', async () => {
    const calls = backendAnswering()
    const res = await proxyToMeetApi(
      new Request('http://meet.test/api/meetings/ws_1/abc/join', { method: 'POST', body: JSON.stringify({ name: 'x'.repeat(5000), email: 'a@b.c' }) }),
      'meetings/ws_1/abc/join',
    )
    expect(res.status).toBe(413)
    expect(calls).toHaveLength(0)
  })

  it('answers 502 when the backend does not answer or is not configured', async () => {
    vi.stubEnv('MEET_PORTAL_BACKEND_URL', '')
    const res = await proxyToMeetApi(new Request('http://meet.test/api/meetings/ws_1/abc'), 'meetings/ws_1/abc')
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: { code: 'BAD_GATEWAY', message: 'The meeting service did not answer.' } })
  })
})
