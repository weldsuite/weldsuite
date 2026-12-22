import { afterEach, describe, expect, it, vi } from 'vitest'
import { appOrigin, backendBaseUrl, originOf, publicOrigin, stripTrailingSlashes } from '@/lib/server/config'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('the portal settings', () => {
  it('takes only http(s) origins', () => {
    expect(originOf('https://app.example.org/some/path?x=1')).toBe('https://app.example.org')
    expect(originOf('ftp://files.example.org')).toBeNull()
    expect(originOf('not a url')).toBeNull()
  })

  it('strips trailing slashes, however many', () => {
    expect(stripTrailingSlashes(`http://backend.test${'/'.repeat(10_000)}`)).toBe('http://backend.test')
    expect(stripTrailingSlashes('/')).toBe('')
  })

  it('reads the backend without its trailing slash, and nothing when unset', () => {
    vi.stubEnv('BOOKING_PORTAL_BACKEND_URL', '  http://weldsuite:8789/  ')
    expect(backendBaseUrl()).toBe('http://weldsuite:8789')
    vi.stubEnv('BOOKING_PORTAL_BACKEND_URL', '   ')
    expect(backendBaseUrl()).toBeNull()
  })

  it("offers sign-in only with the platform's origin", () => {
    vi.stubEnv('BOOKING_PORTAL_APP_URL', 'https://app.example.org/')
    expect(appOrigin()).toBe('https://app.example.org')
    vi.stubEnv('BOOKING_PORTAL_APP_URL', '')
    expect(appOrigin()).toBeNull()
  })
})

describe("the portal's public origin", () => {
  it('is the configured one when there is one', () => {
    vi.stubEnv('BOOKING_PORTAL_PUBLIC_URL', 'https://book.example.org/')
    expect(publicOrigin(new Headers({ host: 'internal:3000' }))).toBe('https://book.example.org')
  })

  it("is the request's own behind the ingress", () => {
    vi.stubEnv('BOOKING_PORTAL_PUBLIC_URL', 'not a url')
    expect(publicOrigin(new Headers({ 'x-forwarded-host': 'book.example.org', 'x-forwarded-proto': 'https', host: 'pod:3000' }))).toBe(
      'https://book.example.org',
    )
    expect(publicOrigin(new Headers({ host: 'book.example.org', 'x-forwarded-proto': 'http' }))).toBe('http://book.example.org')
  })

  it('assumes plain http only for localhost', () => {
    vi.stubEnv('BOOKING_PORTAL_PUBLIC_URL', '')
    expect(publicOrigin(new Headers({ host: 'localhost:3037' }))).toBe('http://localhost:3037')
    expect(publicOrigin(new Headers({ host: 'book.example.org', 'x-forwarded-proto': 'gopher' }))).toBe('https://book.example.org')
    expect(publicOrigin(new Headers())).toBe('http://localhost')
    expect(publicOrigin(new Headers({ host: 'bad host name' }))).toBe('http://localhost')
  })
})
