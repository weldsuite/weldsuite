/**
 * Deploying from GitHub Actions without an API key: the run asks GitHub for
 * an OIDC token for the WeldSuite API's origin, and the API checks it against
 * the repository connected to the app (Apps → Manage → the app → Deploy from
 * GitHub). The job needs `permissions: id-token: write`.
 */

import { CliError } from './errors.js';

type Env = Record<string, string | undefined>;

/** Whether this is a GitHub Actions job allowed to ask for an OIDC token. */
export function githubOidcAvailable(env: Env = process.env): boolean {
  return Boolean(env.ACTIONS_ID_TOKEN_REQUEST_URL && env.ACTIONS_ID_TOKEN_REQUEST_TOKEN);
}

/**
 * The audience the server wants the token for: its canonical API origin,
 * which may not be the name `apiUrl` calls it by (`api.<domain>` beside
 * `app.<domain>`).
 */
export async function gitDeployAudience(apiUrl: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  let response: Response;
  try {
    response = await fetchImpl(`${apiUrl}/v1/user-apps/git-deploys`, { headers: { Accept: 'application/json' } });
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    throw new CliError(`Could not reach ${apiUrl}: ${detail}`);
  }
  if (response.status === 404) {
    throw new CliError(`${apiUrl} doesn't take deploys from GitHub yet: deploy with WELD_API_KEY instead.`);
  }
  const body = (await response.json().catch(() => undefined)) as
    | { data?: { audience?: unknown }; error?: { message?: unknown } }
    | undefined;
  if (!response.ok || typeof body?.data?.audience !== 'string' || body.data.audience.length === 0) {
    const message = typeof body?.error?.message === 'string' ? body.error.message : `HTTP ${response.status}`;
    throw new CliError(`${apiUrl} can't take deploys from GitHub: ${message}`);
  }
  return body.data.audience;
}

/** The run's OIDC token for `audience` (the API origin, as the server expects it). */
export async function githubOidcToken(
  audience: string,
  env: Env = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const requestUrl = env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const requestToken = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!requestUrl || !requestToken) {
    throw new CliError(
      'No GitHub Actions OIDC token: run this in a GitHub Actions job with `permissions: id-token: write`, or set WELD_API_KEY.',
    );
  }
  const url = new URL(requestUrl);
  url.searchParams.set('audience', audience);
  let response: Response;
  try {
    response = await fetchImpl(url, { headers: { Authorization: `bearer ${requestToken}` } });
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    throw new CliError(`Could not get a GitHub Actions OIDC token: ${detail}`);
  }
  if (!response.ok) {
    throw new CliError(`Could not get a GitHub Actions OIDC token: HTTP ${response.status}`);
  }
  const body = (await response.json().catch(() => undefined)) as { value?: unknown } | undefined;
  if (typeof body?.value !== 'string' || body.value.length === 0) {
    throw new CliError('GitHub Actions answered without an OIDC token.');
  }
  return body.value;
}
