/**
 * Resolve the app API, login and external API hosts for login + API calls.
 */

const PROD_EXTERNAL = 'https://api.weldsuite.eu';
const TEST_EXTERNAL = 'https://api.test.weldsuite.eu';
// The EU install serves the app API on the platform's own host.
const PROD_APP_API = 'https://app.weldsuite.eu';
const TEST_APP_API = 'https://app.test.weldsuite.eu';
// `weld login` approves its code on the platform's `/cli-auth` page.
const PROD_LOGIN = 'https://app.weldsuite.eu';
const TEST_LOGIN = 'https://app.test.weldsuite.eu';
const PROD_PLATFORM = 'https://app.weldsuite.eu';
const TEST_PLATFORM = 'https://app.test.weldsuite.eu';

function trimSlash(url: string): string {
  return url.replace(/(?<!\/)\/+$/, '');
}

/** EU's test hosts (`api.test.weldsuite.eu`), and Global's old `-test` names, which still answer. */
function looksLikeTest(url: string): boolean {
  return /\.test\.weldsuite\.eu|api-test\.weldsuite\.org|app-api-test\.weldsuite\.org|developer-test\.weldsuite\.org|app-test\.weldsuite\.org|-test\./.test(
    url,
  );
}

export function defaultExternalApiUrl(): string {
  return trimSlash(process.env.WELD_API_URL ?? PROD_EXTERNAL);
}

export function resolveAppApiUrl(externalApiUrl?: string): string {
  if (process.env.WELD_APP_API_URL) return trimSlash(process.env.WELD_APP_API_URL);
  const external = externalApiUrl ?? defaultExternalApiUrl();
  return looksLikeTest(external) ? TEST_APP_API : PROD_APP_API;
}

export function resolveLoginUrl(externalApiUrl?: string): string {
  if (process.env.WELD_LOGIN_URL) return trimSlash(process.env.WELD_LOGIN_URL);
  const external = externalApiUrl ?? defaultExternalApiUrl();
  return looksLikeTest(external) ? TEST_LOGIN : PROD_LOGIN;
}

/** Platform SPA origin for `/apps/{code}` deep links. */
export function resolvePlatformUrl(externalApiUrl?: string): string {
  if (process.env.WELD_PLATFORM_URL) return trimSlash(process.env.WELD_PLATFORM_URL);
  const external = externalApiUrl ?? defaultExternalApiUrl();
  return looksLikeTest(external) ? TEST_PLATFORM : PROD_PLATFORM;
}

export {
  PROD_EXTERNAL,
  TEST_EXTERNAL,
  PROD_APP_API,
  TEST_APP_API,
  PROD_LOGIN,
  TEST_LOGIN,
  PROD_PLATFORM,
  TEST_PLATFORM,
};
