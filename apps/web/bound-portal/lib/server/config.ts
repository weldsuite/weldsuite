/**
 * The portal's settings, from the environment (server only; the browser never
 * learns the backend's address):
 *
 * - `BOUND_PORTAL_BACKEND_URL`: the WeldSuite server (`weldsuite serve`), e.g. `http://localhost:8080`.
 */

function env(name: string): string | undefined {
  const value = process.env[name]?.trim()
  return value ? value : undefined
}

/** The value without trailing slashes (a linear scan: a `/\/+$/` regex backtracks quadratically on a long run of slashes). */
function stripTrailingSlashes(value: string): string {
  let end = value.length
  while (end > 0 && value.charCodeAt(end - 1) === 47) end--
  return value.slice(0, end)
}

/** The backend's base URL without a trailing slash; null while it is not set. */
export function backendBaseUrl(): string | null {
  const value = env('BOUND_PORTAL_BACKEND_URL')
  return value ? stripTrailingSlashes(value) : null
}
