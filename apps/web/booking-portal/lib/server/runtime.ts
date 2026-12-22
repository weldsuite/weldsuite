/**
 * Server-only: where the portal calls the backend. The portal reaches the
 * WeldSuite server over HTTP (`BOOKING_PORTAL_BACKEND_URL`, which the Helm chart
 * sets). A booking's signed manage token, which the browser sends as a bearer
 * header, is the only credential, so there is no shared secret. Never import
 * this from a client component.
 */
import { backendBaseUrl } from '@/lib/server/config'

const PREFIX = '/public/booking'

export interface Backend {
  /** Origin + `/public/booking`, e.g. `http://localhost:8080/public/booking`. */
  base: string
  send: (url: string, init: RequestInit) => Promise<Response>
}

export function backend(): Backend {
  const origin = backendBaseUrl()
  if (!origin) throw new Error('BOOKING_PORTAL_BACKEND_URL is not set: the booking portal has no backend to talk to (ADR FE-017).')
  return { base: `${origin}${PREFIX}`, send: (url, init) => fetch(url, init) }
}
