import { afterEach, describe, expect, it, vi } from 'vitest'
import { backend, respondentCountry, respondentIp } from './runtime'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const request = (forwardedFor?: string) =>
  new Request('https://forms.example/f/abc', { headers: forwardedFor ? { 'x-forwarded-for': forwardedFor } : {} })

describe('backend', () => {
  it('serves /public/forms from FORMS_PORTAL_BACKEND_URL, without its trailing slashes', async () => {
    vi.stubEnv('FORMS_PORTAL_BACKEND_URL', 'http://weldsuite:8080//')
    vi.stubEnv('FORMS_PORTAL_SECRET', 'key')
    const fetchMock = vi.fn(async () => new Response('ok'))
    vi.stubGlobal('fetch', fetchMock)

    const api = backend()
    expect(api.base).toBe('http://weldsuite:8080/public/forms')
    expect(api.secret).toBe('key')
    await api.send(`${api.base}/f/abc`, { method: 'GET' })
    expect(fetchMock).toHaveBeenCalledWith('http://weldsuite:8080/public/forms/f/abc', { method: 'GET' })
  })

  it('refuses to run without a backend', () => {
    vi.stubEnv('FORMS_PORTAL_BACKEND_URL', '')
    expect(() => backend()).toThrow(/FORMS_PORTAL_BACKEND_URL is not set/)
  })
})

describe('respondentIp', () => {
  it('trusts one proxy (the ingress) by default', () => {
    vi.stubEnv('FORMS_PORTAL_TRUSTED_PROXIES', '')
    expect(respondentIp(request('203.0.113.7, 10.0.0.1'))).toBe('10.0.0.1')
  })

  it('skips as many hops as FORMS_PORTAL_TRUSTED_PROXIES names', () => {
    vi.stubEnv('FORMS_PORTAL_TRUSTED_PROXIES', '2')
    expect(respondentIp(request('203.0.113.7, 10.0.0.1'))).toBe('203.0.113.7')
  })

  it('has no address without X-Forwarded-For', () => {
    expect(respondentIp(request())).toBeNull()
  })
})

describe('respondentCountry', () => {
  it('never names a country behind an ingress', () => {
    expect(respondentCountry(request('203.0.113.7'))).toBeNull()
  })
})
