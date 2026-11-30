/**
 * Server-only: what the portal takes from the platform it runs on, its Node
 * container on Kubernetes (ADR FE-017). The portal reaches the backend over
 * HTTP: `FORMS_PORTAL_BACKEND_URL` and `FORMS_PORTAL_SECRET` (the Helm chart
 * sets them), and `FORMS_PORTAL_TRUSTED_PROXIES` for the respondent's address.
 * Never import this from a client component.
 */

import { forwardedClientIp } from '@/lib/forwarded-ip'

/** Where /public/forms/* is served and how to reach it. */
export interface Backend {
  /** Origin + `/public/forms`, e.g. `http://localhost:8080/public/forms`. */
  base: string
  /** The shared key for X-Forms-Portal-Key; undefined when the deployment has none. */
  secret: string | undefined
  send: (url: string, init: RequestInit) => Promise<Response>
}

const PREFIX = '/public/forms'

/** Drops every trailing slash with a single scan (a `/\/+$/` regex backtracks quadratically on long runs). */
function stripTrailingSlashes(value: string): string {
  let end = value.length
  while (end > 0 && value[end - 1] === '/') end--
  return value.slice(0, end)
}

export function backend(): Backend {
  const origin = stripTrailingSlashes(process.env.FORMS_PORTAL_BACKEND_URL ?? '')
  if (!origin) throw new Error('FORMS_PORTAL_BACKEND_URL is not set: the forms portal has no backend to talk to (ADR FE-017).')
  return { base: `${origin}${PREFIX}`, secret: process.env.FORMS_PORTAL_SECRET, send: (url, init) => fetch(url, init) }
}

/**
 * The respondent's IP from `X-Forwarded-For`, as the ingress controller in
 * front of the portal reports it. `FORMS_PORTAL_TRUSTED_PROXIES` is how many
 * proxies append to the header (1, the ingress; 2 with a CDN the ingress trusts).
 */
export function respondentIp(request: Request): string | null {
  const hops = Number.parseInt(process.env.FORMS_PORTAL_TRUSTED_PROXIES ?? '1', 10)
  return forwardedClientIp(request.headers.get('x-forwarded-for'), Number.isNaN(hops) ? 1 : hops)
}

/** Behind an ingress there is no country header the portal can trust; `X-Respondent-Country` is simply left out. */
export function respondentCountry(_request: Request): string | null {
  return null
}
