/**
 * Server-only: where the portal calls the backend. The portal reaches the
 * WeldSuite server over HTTP (`MEET_PORTAL_BACKEND_URL`, which the Helm chart
 * sets). The meeting's join code and the guest token the join hands out are
 * the only credentials, so there is no shared secret. Never import this from
 * a client component.
 */
import { backendBaseUrl } from '@/lib/server/config'

const PREFIX = '/public/meet'

export interface Backend {
  /** Origin + `/public/meet`, e.g. `http://localhost:8080/public/meet`. */
  base: string
  send: (url: string, init: RequestInit) => Promise<Response>
}

export function backend(): Backend {
  const origin = backendBaseUrl()
  if (!origin) throw new Error('MEET_PORTAL_BACKEND_URL is not set: the meet portal has no backend to talk to (ADR FE-017).')
  return { base: `${origin}${PREFIX}`, send: (url, init) => fetch(url, init) }
}
