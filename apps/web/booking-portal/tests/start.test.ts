import { bookingPortal as nl } from '@weldsuite/i18n/locales/nl/booking-portal'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PageData } from '@/lib/page-data'

// Start's builders need its compiler and runtime: here each hands back what it was given.
vi.mock('@tanstack/react-start', () => ({
  createMiddleware: () => ({ server: <T>(run: T) => run }),
  createCsrfMiddleware: <T>(options: T) => options,
  createStart: <T>(build: () => T) => build(),
  createServerFn: () => ({ handler: <T>(handler: T) => handler }),
  // The server half, as when the page is rendered on the server.
  createIsomorphicFn: () => ({ server: <T>(run: T) => ({ client: () => run }) }),
}))

const request = vi.hoisted(() => ({ headers: new Headers(), nonce: undefined as string | undefined }))
vi.mock('@tanstack/react-start/server', () => ({
  getRequest: () => new Request('https://book.example.org/acme/intro', { headers: request.headers }),
  getRequestHeader: (name: string) => (name === 'x-csp-nonce' ? request.nonce : undefined),
}))

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  createRouter: <T>(options: T) => options,
}))
vi.mock('../src/routeTree.gen', () => ({ routeTree: { id: '__root__' } }))

afterEach(() => {
  vi.unstubAllEnvs()
  request.headers = new Headers()
  request.nonce = undefined
})

interface Middleware {
  (input: { next: () => Promise<{ response: Response }> }): Promise<{ response: Response }>
}
interface Csrf {
  filter: (input: { request: Request }) => boolean
}

describe('the app on the server', () => {
  it('stamps every response with headers that keep a manage link private', async () => {
    const { startInstance } = await import('@/src/start')
    const [securityHeaders] = (startInstance as unknown as { requestMiddleware: [Middleware, Csrf] }).requestMiddleware
    const result = await securityHeaders({ next: async () => ({ response: new Response('page') }) })
    const headers = Object.fromEntries(result.response.headers)
    expect(headers).toMatchObject({
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'x-robots-tag': 'noindex, nofollow',
      'x-frame-options': 'DENY',
      'cache-control': 'private, no-store',
    })
  })

  it('checks the origin of writes only', async () => {
    const { startInstance } = await import('@/src/start')
    const [, csrf] = (startInstance as unknown as { requestMiddleware: [Middleware, Csrf] }).requestMiddleware
    const at = (method: string) => ({ request: new Request('https://book.example.org/api/pages/acme/intro/bookings', { method }) })
    expect([csrf.filter(at('GET')), csrf.filter(at('HEAD')), csrf.filter(at('POST'))]).toEqual([false, false, true])
  })

  it("renders with the request's CSP nonce, and without one when there is none", async () => {
    const { getRouter } = await import('@/src/router')
    request.nonce = 'n0nce'
    expect(getRouter()).toMatchObject({ ssr: { nonce: 'n0nce' }, defaultPreload: false, scrollRestoration: true })
    request.nonce = undefined
    expect(getRouter()).toMatchObject({ ssr: undefined })
  })

  it("hands the page the request's language and the two origins", async () => {
    vi.stubEnv('BOOKING_PORTAL_PUBLIC_URL', '')
    vi.stubEnv('BOOKING_PORTAL_APP_URL', 'https://app.example.org')
    request.headers = new Headers({ cookie: 'locale=nl', host: 'book.example.org', 'x-forwarded-proto': 'https' })
    const { getPageData } = await import('@/lib/page-data')
    const data = await (getPageData as unknown as () => Promise<PageData>)()
    expect(data).toEqual({ locale: 'nl', strings: nl, publicOrigin: 'https://book.example.org', appOrigin: 'https://app.example.org' })
  })
})
