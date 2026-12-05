/**
 * Server-only: what the portal takes from the platform it runs on, its Node
 * container on Kubernetes (ADR FE-017). The portal reaches the backend over
 * HTTP: `PRESENT_PORTAL_BACKEND_URL` (the Helm chart sets it). The join code
 * and a link's token are the only credentials, so there is no shared secret.
 * Never import this from a client component.
 */

const PREFIX = '/public/present'

/** Drops every trailing slash with a single scan (a `/\/+$/` regex backtracks quadratically on long runs). */
function stripTrailingSlashes(value: string): string {
  let end = value.length
  while (end > 0 && value[end - 1] === '/') end--
  return value.slice(0, end)
}

export interface Backend {
  /** Origin + `/public/present`, e.g. `http://localhost:8080/public/present`. */
  base: string
  send: (url: string, init: RequestInit) => Promise<Response>
}

export function backend(): Backend {
  const origin = stripTrailingSlashes(process.env.PRESENT_PORTAL_BACKEND_URL ?? '')
  if (!origin) throw new Error('PRESENT_PORTAL_BACKEND_URL is not set: the present portal has no backend to talk to (ADR FE-017).')
  return { base: `${origin}${PREFIX}`, send: (url, init) => fetch(url, init) }
}
