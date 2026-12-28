import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchFormAtPath } from './forms-api'

const request = new Request('https://forms.acme.com/contact')
const answer = (status: number, body: unknown) => vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }))

beforeEach(() => {
  vi.stubEnv('FORMS_PORTAL_BACKEND_URL', 'http://weldsuite:8080')
  vi.stubEnv('FORMS_PORTAL_SECRET', 'key')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('fetchFormAtPath', () => {
  it('asks for the path on the host the respondent is on', async () => {
    const fetchMock = answer(200, { data: { publicId: 'pub1' } })
    vi.stubGlobal('fetch', fetchMock)
    expect(await fetchFormAtPath(request, 'contact')).toBe('pub1')
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('http://weldsuite:8080/public/forms/host/forms/contact')
    expect(new Headers(init?.headers).get('X-Forms-Host')).toBe('forms.acme.com')
  })

  it('finds nothing at a path without a form, or in an answer without an id', async () => {
    vi.stubGlobal('fetch', answer(404, { error: { code: 'NOT_FOUND' } }))
    expect(await fetchFormAtPath(request, 'contact')).toBeNull()
    vi.stubGlobal('fetch', answer(200, { data: {} }))
    expect(await fetchFormAtPath(request, 'contact')).toBeNull()
  })

  it('fails when the backend does, so "nothing here" is never remembered', async () => {
    vi.stubGlobal('fetch', answer(500, {}))
    await expect(fetchFormAtPath(request, 'contact')).rejects.toThrow('500')
  })
})
