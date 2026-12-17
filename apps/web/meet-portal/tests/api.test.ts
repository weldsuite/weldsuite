import { afterEach, describe, expect, it, vi } from 'vitest'
import { getMeeting, joinMeeting, leaveMeeting, listMessages, sendMessage } from '@/lib/client/api'
import { guest, info, joined } from './fixtures'

afterEach(() => {
  vi.unstubAllGlobals()
})

function answering(status: number, body: unknown) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
  )
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const message = { id: 'm1', authorId: 'guest:guest@example.com', authorName: 'Guest', content: 'Hi', createdAt: '2026-12-17T10:00:00Z' }

describe('the page calls', () => {
  it("reads a meeting through the page's own /api", async () => {
    const fetch = answering(200, { data: info })
    expect(await getMeeting('ws 1', 'abc/def')).toEqual({ ok: true, data: info })
    const [url, init] = fetch.mock.calls[0]!
    expect(url).toBe('/api/meetings/ws%201/abc%2Fdef')
    expect(init?.credentials).toBe('same-origin')
    expect(init?.headers).toEqual({ Accept: 'application/json' })
  })

  it("answers the backend's error code from its envelope", async () => {
    answering(404, { error: { code: 'NOT_FOUND', message: 'No such meeting' } })
    expect(await getMeeting('ws_1', 'abc')).toEqual({ ok: false, status: 404, code: 'NOT_FOUND' })
  })

  it('names a 429 without an envelope RATE_LIMITED, and any other status by its number', async () => {
    answering(429, 'slow down')
    expect(await getMeeting('ws_1', 'abc')).toEqual({ ok: false, status: 429, code: 'RATE_LIMITED' })
    answering(503, { nope: true })
    expect(await getMeeting('ws_1', 'abc')).toEqual({ ok: false, status: 503, code: 'HTTP_503' })
  })

  it('answers NETWORK when nothing answered', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    expect(await getMeeting('ws_1', 'abc')).toEqual({ ok: false, status: 0, code: 'NETWORK' })
  })

  it('answers BAD_RESPONSE for an answer of another shape', async () => {
    answering(200, { data: { title: 'no id' } })
    expect(await getMeeting('ws_1', 'abc')).toEqual({ ok: false, status: 200, code: 'BAD_RESPONSE' })
    answering(200, 'not json')
    expect(await getMeeting('ws_1', 'abc')).toEqual({ ok: false, status: 200, code: 'BAD_RESPONSE' })
  })

  it('posts the guest to join', async () => {
    const fetch = answering(200, { data: joined })
    const result = await joinMeeting('ws_1', 'abc', guest)
    expect(result).toEqual({ ok: true, data: joined })
    const [url, init] = fetch.mock.calls[0]!
    expect(url).toBe('/api/meetings/ws_1/abc/join')
    expect(init?.method).toBe('POST')
    expect(init?.body).toBe(JSON.stringify(guest))
    expect(init?.headers).toEqual({ Accept: 'application/json', 'Content-Type': 'application/json' })
  })

  it('tells the backend the guest left, never throwing', async () => {
    const fetch = answering(200, {})
    await leaveMeeting('guest-token', { keepalive: true })
    expect(fetch).toHaveBeenCalledWith('/api/leave', {
      method: 'POST',
      keepalive: true,
      credentials: 'same-origin',
      headers: { Authorization: 'Bearer guest-token' },
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('offline')
      }),
    )
    await expect(leaveMeeting('guest-token')).resolves.toBeUndefined()
  })

  it('pages through the chat with the guest token', async () => {
    const fetch = answering(200, { data: { messages: [message], hasMore: true, nextCursor: 'c2' } })
    const first = await listMessages('guest-token')
    expect(first.ok && first.data.nextCursor).toBe('c2')
    await listMessages('guest-token', 'c2')
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/messages?limit=50', '/api/messages?limit=50&before=c2'])
    expect(fetch.mock.calls[0]![1]?.headers).toEqual({ Accept: 'application/json', Authorization: 'Bearer guest-token' })
  })

  it('sends a message, with its HTML only when there is some', async () => {
    const fetch = answering(201, { data: message })
    const sent = await sendMessage('guest-token', 'Hi')
    expect(sent.ok && sent.data.id).toBe('m1')
    await sendMessage('guest-token', 'Hi', '<p>Hi</p>')
    expect(fetch.mock.calls.map(([, init]) => init?.body)).toEqual([
      JSON.stringify({ content: 'Hi' }),
      JSON.stringify({ content: 'Hi', htmlContent: '<p>Hi</p>' }),
    ])
  })
})
