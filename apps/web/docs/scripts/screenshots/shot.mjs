/**
 * Helpers for the per-module screenshot lists in this folder.
 *
 * `moduleShot(file, route, readySelector, options)` captures the real module
 * mounted under `/preview<route>` (`src/routes/preview/<module>/`, wrapped in
 * `PreviewModuleShell`). `options.mockRoutes(page, env)` answers the screen's
 * API calls from fixtures (`mockApi` in `../mock-api.mjs`), `options.steps(page)`
 * clicks its way to the screen once `readySelector` is visible.
 */
import { mockApi } from '../mock-api.mjs'
import { PREVIEW_API_ORIGIN } from '../eu-config.mjs'

export function moduleShot(file, route, readySelector, options = {}) {
  return {
    file,
    url: (env) => `${env.platformBase}/preview${route}`,
    selector: '[data-screenshot-frame]',
    readySelector,
    // Shell widgets retry failed requests, so the network may never go idle.
    waitUntil: 'load',
    ...options,
  }
}

/** `mockApi` for the preview API origin: `handlers` as in `../mock-api.mjs`. */
export function fixtures(handlers) {
  return (page, env) => mockApi(page, new URL(env.platformBase).origin, handlers)
}

/** Answers `handlers` first and hands every other call on to `base` (a video's `mockRoutes`). */
export const extend = (base, handlers) => async (page, env) => {
  await base(page, env)
  const platformOrigin = new URL(env.platformBase).origin
  await page.route(
    (url) => url.pathname.startsWith('/api/') && url.origin !== platformOrigin,
    async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      const signature = `${request.method()} ${url.pathname}`
      const match = handlers.find(([m]) => (typeof m === 'string' ? m === signature : m.test(signature)))
      if (!match) return route.fallback()
      const body = await match[1]({ url })
      await route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    },
  )
}

/** Unix-ish ISO timestamps relative to now, so lists read "2 hours ago". */
export const minutesAgo = (m) => new Date(Date.now() - m * 60_000).toISOString()
export const hoursAgo = (h) => minutesAgo(h * 60)
export const daysAgo = (d) => minutesAgo(d * 24 * 60)
export const daysFromNow = (d) => minutesAgo(-d * 24 * 60)

/** A cursor page in the API's list shape. */
export const list = (rows) => ({ data: rows, pagination: { totalCount: rows.length, hasMore: false, cursor: null } })

export { PREVIEW_API_ORIGIN }

/**
 * The preview workspace's legal entity: a Dutch B.V. keeping its books in euros.
 * Screens that price, invoice or default a currency read it from
 * `GET /api/legal-entities`; add `legalEntitiesHandler` to their fixtures.
 */
export const ACME_ENTITY = {
  id: 'le_acme_nl',
  name: 'Acme Studio',
  legalName: 'Acme Studio B.V.',
  dba: null,
  entityType: 'bv',
  jurisdictionCode: 'NL',
  baseCurrency: 'EUR',
  locale: 'nl-NL',
  timezone: 'Europe/Amsterdam',
  address: { line1: 'Keizersgracht 120', city: 'Amsterdam', postalCode: '1015 CW', country: 'NL' },
  contact: { email: 'finance@acme.example', phone: '+31 20 555 0142' },
  branding: null,
  fiscalYearStart: 1,
  fiscalYearConfig: null,
  taxClassification: null,
  isDefault: true,
  isActive: true,
  accessRestricted: false,
  enabledApps: ['weldbooks', 'weldhr'],
  createdAt: '2026-01-15T12:00:00.000Z',
  updatedAt: '2026-01-15T12:00:00.000Z',
}

export const legalEntitiesHandler = [/^GET \/api\/legal-entities$/, () => ({ data: [ACME_ENTITY] })]
