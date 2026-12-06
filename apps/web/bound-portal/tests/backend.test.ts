import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { confirm, getPage, reasonForStatus, readerHeaders, savePreferences, unsubscribe } from '@/lib/server/backend'
import { postConfirm, postPreferences, postUnsubscribe, readForm } from '@/lib/server/form-posts'

const TOKEN = 'ws_abc.bsnd_1.AAAAAAAAAAAAAAAAAAAAAA'
const fetchMock = vi.fn()

beforeEach(() => {
  vi.stubEnv('BOUND_PORTAL_BACKEND_URL', 'http://backend.test//')
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  fetchMock.mockReset()
})

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const err = { error: { code: 'c', message: 'm' } }
const reader = new Headers({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1', 'user-agent': 'Mail/1.0', 'accept-language': 'nl', cookie: 'secret=1' })
const pageData = {
  workspace: { name: 'Acme', logoUrl: null, color: '#123456' },
  email: 'j***@example.com',
  locale: 'nl',
  topic: { id: 't1', name: 'News' },
  topics: [{ id: 't1', name: 'News', description: null, subscribed: true }],
}

function sentInit(call = 0): RequestInit {
  return (fetchMock.mock.calls[call]?.[1] ?? {}) as RequestInit
}

describe('backend', () => {
  it('maps statuses to reasons', () => {
    expect(reasonForStatus(404)).toBe('not_found')
    expect(reasonForStatus(410)).toBe('not_found')
    expect(reasonForStatus(409)).toBe('conflict')
    expect(reasonForStatus(429)).toBe('rate_limited')
    expect(reasonForStatus(503)).toBe('unavailable')
    expect(reasonForStatus(422)).toBe('invalid')
    expect(reasonForStatus(500)).toBe('network')
  })

  it("passes on the reader's address, agent and language, and nothing else", () => {
    expect(readerHeaders(reader)).toEqual({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1', 'user-agent': 'Mail/1.0', 'accept-language': 'nl' })
  })

  it('reads a page from the token path', async () => {
    fetchMock.mockResolvedValue(json({ data: pageData }))
    const result = await getPage('preferences', TOKEN, reader)
    expect(result).toEqual({ ok: true, data: pageData })
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`http://backend.test/public/bound/pages/preferences/${TOKEN}`)
    expect(sentInit().redirect).toBe('error')
    expect((sentInit().headers as Record<string, string>)['x-forwarded-for']).toBe('203.0.113.9, 10.0.0.1')
  })

  it('an implausible token costs no call', async () => {
    expect(await getPage('unsubscribe', '../etc', reader)).toEqual({ ok: false, reason: 'not_found' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('without a configured backend nothing is fetched', async () => {
    vi.stubEnv('BOUND_PORTAL_BACKEND_URL', '')
    expect((await getPage('unsubscribe', TOKEN, reader)).ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('an answer off the contract, or none, is a network failure', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: { nope: true } }))
    expect(await getPage('unsubscribe', TOKEN, reader)).toEqual({ ok: false, reason: 'network' })
    fetchMock.mockRejectedValueOnce(new Error('down'))
    expect(await getPage('unsubscribe', TOKEN, reader)).toEqual({ ok: false, reason: 'network' })
  })

  it('unsubscribes with a scope and a reason', async () => {
    fetchMock.mockResolvedValue(json({ data: { status: 'unsubscribed' } }))
    expect((await unsubscribe(TOKEN, { scope: 'all', reason: 'too_many' }, reader)).ok).toBe(true)
    expect(sentInit().method).toBe('POST')
    expect(JSON.parse(String(sentInit().body))).toEqual({ scope: 'all', reason: 'too_many' })
  })

  it('saves preferences with PUT', async () => {
    fetchMock.mockResolvedValue(json({ data: pageData }))
    await savePreferences(TOKEN, [{ id: 't1', subscribed: false }], reader)
    expect(sentInit().method).toBe('PUT')
    expect(JSON.parse(String(sentInit().body))).toEqual({ topics: [{ id: 't1', subscribed: false }] })
  })

  it('reads a refused change as its reason', async () => {
    fetchMock.mockResolvedValue(json(err, 429))
    expect(await savePreferences(TOKEN, [], reader)).toEqual({ ok: false, reason: 'rate_limited' })
  })

  it('confirms, and reads 404 / 410 as invalid / expired', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: { status: 'confirmed', workspace: { name: 'Acme' }, topics: [{ id: 't1', name: 'News' }] } }))
    expect(await confirm('ws_abc.ABCDEFGHIJKLMNOPQRSTUVWXYZ012345', reader)).toMatchObject({ ok: true, data: { status: 'confirmed' } })
    fetchMock.mockResolvedValueOnce(json(err, 404))
    expect(await confirm('ws_abc.ABCDEFGHIJKLMNOPQRSTUVWXYZ012345', reader)).toEqual({ ok: true, data: { status: 'invalid', topics: [] } })
    fetchMock.mockResolvedValueOnce(json(err, 410))
    expect(await confirm('ws_abc.ABCDEFGHIJKLMNOPQRSTUVWXYZ012345', reader)).toEqual({ ok: true, data: { status: 'expired', topics: [] } })
    expect(await confirm('not a token', reader)).toEqual({ ok: true, data: { status: 'invalid', topics: [] } })
  })
})

function formPost(body: string, headers: Record<string, string> = {}): Request {
  return new Request('http://portal.test/x', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': String(body.length), ...headers },
    body,
  })
}

describe('form posts', () => {
  it('reads only small urlencoded forms', async () => {
    expect(await readForm(formPost('a=1'))).toBeInstanceOf(URLSearchParams)
    expect(await readForm(formPost('a=1', { 'content-type': 'application/json' }))).toBeNull()
    expect(await readForm(formPost('a'.repeat(20_000)))).toBeNull()
  })

  it('unsubscribes and answers 303 with the result', async () => {
    fetchMock.mockResolvedValue(json({ data: { status: 'unsubscribed' } }))
    const response = await postUnsubscribe(formPost('scope=topic&reason=other&details=no+thanks'), TOKEN)
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe(`/unsubscribe/${TOKEN}?done=topic`)
    expect(JSON.parse(String(sentInit().body))).toEqual({ scope: 'topic', reason: 'other: no thanks' })
  })

  it('refuses a post without a scope, without calling the backend', async () => {
    const response = await postUnsubscribe(formPost('reason=too_many'), TOKEN)
    expect(response.headers.get('location')).toBe(`/unsubscribe/${TOKEN}?error=invalid`)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('carries a backend failure back to the page', async () => {
    fetchMock.mockResolvedValue(json(err, 429))
    const response = await postUnsubscribe(formPost('scope=all'), TOKEN)
    expect(response.headers.get('location')).toBe(`/unsubscribe/${TOKEN}?error=rate_limited`)
  })

  it('saves every listed topic, on when switched on', async () => {
    fetchMock.mockResolvedValue(json({ data: pageData }))
    const response = await postPreferences(formPost('topic=t1&topic=t2&subscribed=t2'), TOKEN)
    expect(response.headers.get('location')).toBe(`/preferences/${TOKEN}?saved=topics`)
    expect(JSON.parse(String(sentInit().body))).toEqual({ topics: [{ id: 't1', subscribed: false }, { id: 't2', subscribed: true }] })
  })

  it('turns every topic off for "unsubscribe from everything"', async () => {
    fetchMock.mockResolvedValue(json({ data: pageData }))
    const response = await postPreferences(formPost('topic=t1&topic=t2&subscribed=t2&intent=unsubscribe_all'), TOKEN)
    expect(response.headers.get('location')).toBe(`/preferences/${TOKEN}?saved=all`)
    expect(JSON.parse(String(sentInit().body))).toEqual({ topics: [{ id: 't1', subscribed: false }, { id: 't2', subscribed: false }] })
  })

  it('confirms from the no-script button', async () => {
    fetchMock.mockResolvedValue(json(err, 410))
    const token = 'ws_abc.ABCDEFGHIJKLMNOPQRSTUVWXYZ012345'
    const response = await postConfirm(formPost(''), token)
    expect(response.headers.get('location')).toBe(`/confirm/${token}?status=expired`)
  })
})
