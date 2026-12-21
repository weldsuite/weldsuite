/**
 * The portal's settings, from the environment (server only; the browser never
 * learns the backend's address):
 *
 * - `BOOKING_PORTAL_BACKEND_URL`: the WeldSuite server (`weldsuite serve`), e.g. `http://localhost:8080`.
 * - `BOOKING_PORTAL_PUBLIC_URL`: this portal's own origin (`https://book.example.org`). Optional: taken
 *   from the request's Host and `X-Forwarded-Proto` when unset. It is the origin of the example link on the
 *   start page; the manage links in the emails are built by the server from its own `BOOKING_PORTAL_URL`.
 * - `BOOKING_PORTAL_APP_URL`: the platform's origin (`https://app.example.org`). Optional: the page
 *   carries it so a link to the workspace's own app can be offered; without it none is.
 */

function env(name: string): string | undefined {
  const value = process.env[name]?.trim()
  return value ? value : undefined
}

/** The origin of an http(s) URL, or null. */
export function originOf(value: string): string | null {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null
  } catch {
    return null
  }
}

/** The value without trailing slashes (a linear scan: a `/\/+$/` regex backtracks quadratically on a long run of slashes). */
export function stripTrailingSlashes(value: string): string {
  let end = value.length
  while (end > 0 && value.charCodeAt(end - 1) === 47) end--
  return value.slice(0, end)
}

/** The backend's base URL without a trailing slash; null while it is not set. */
export function backendBaseUrl(): string | null {
  const value = env('BOOKING_PORTAL_BACKEND_URL')
  return value ? stripTrailingSlashes(value) : null
}

/** The platform's origin; null when the install names none. */
export function appOrigin(): string | null {
  const value = env('BOOKING_PORTAL_APP_URL')
  return value ? originOf(value) : null
}

/** The scheme to assume without `X-Forwarded-Proto`: plain http for localhost, https otherwise. */
function defaultProto(host: string): 'http' | 'https' {
  return /^localhost(:\d+)?$/.test(host) ? 'http' : 'https'
}

/** The origin the booker used: the configured one, else the request's (behind the ingress). */
export function publicOrigin(headers: Headers): string {
  const configured = env('BOOKING_PORTAL_PUBLIC_URL')
  const origin = configured ? originOf(configured) : null
  if (origin) return origin
  const host = headers.get('x-forwarded-host') ?? headers.get('host') ?? 'localhost'
  const forwarded = headers.get('x-forwarded-proto')
  const proto = forwarded === 'http' || forwarded === 'https' ? forwarded : defaultProto(host)
  return originOf(`${proto}://${host}`) ?? 'http://localhost'
}
