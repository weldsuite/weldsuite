import { test as setup, expect, type Page } from '@playwright/test';
import { AUTH_FILE, canSeed, ensureCompany, installApps, tokenClaims } from './helpers/workspace-api';

interface OidcConfig {
  issuer: string;
  clientId: string;
  scopes: string[];
}

/**
 * Start from a session token, for a backend whose issuer has no sign-in page
 * (rust/deploy/local and its `mint-token.mjs`): store it the way oidc-client-ts
 * keeps a signed-in user. The sign-in screens are not exercised.
 */
async function signInWithToken(page: Page, token: string): Promise<void> {
  const config = (await (await page.request.get('/config.json')).json()) as { auth?: OidcConfig };
  if (!config.auth?.clientId) throw new Error('/config.json names no OIDC web client (OIDC_WEB_CLIENT_ID)');
  const { issuer, clientId, scopes } = config.auth;
  const claims = tokenClaims(token);
  const user = {
    access_token: token,
    token_type: 'Bearer',
    scope: scopes.join(' '),
    profile: { name: 'E2E Admin', given_name: 'E2E', family_name: 'Admin', email: 'admin@weldsuite.localhost', ...claims },
    expires_at: claims.exp,
  };
  // A file of the app's origin, so the storage is there before the app boots.
  await page.goto('/favicon.ico');
  await page.evaluate(([key, value]) => window.localStorage.setItem(key, value), [
    `oidc.user:${issuer}:${clientId}`,
    JSON.stringify(user),
  ] as const);
}

async function signInWithPassword(page: Page): Promise<void> {
  // `/auth/login` starts the OIDC redirect; with WeldSuite's own sign-in
  // screens (`auth.signIn: "platform"`) the provider sends the browser back to
  // `/auth/login?authRequest=…`, which shows the email and password form.
  await page.goto('/auth/login');

  await expect(page.locator('h1')).toContainText('Welcome back', { timeout: 30_000 });

  // Fill credentials
  await page.locator('#email').fill(process.env.TEST_USER_EMAIL!);
  await page.locator('#password').fill(process.env.TEST_USER_PASSWORD!);

  const signInButton = page.getByRole('button', { name: 'Sign In' });
  await expect(signInButton).toBeEnabled();
  await signInButton.click();

  // The provider redirects back through /auth/sso-callback; wait for the
  // successful redirect away from the auth pages.
  await expect(page).not.toHaveURL(/\/auth\//, { timeout: 30000 });

  // Confirm the OIDC session is stored before snapshotting: oidc-client-ts
  // keeps the signed-in user in localStorage (`oidc.user:<issuer>:<client>`),
  // which the storageState snapshot below carries into the authed projects.
  await page.waitForFunction(
    () => Object.keys(window.localStorage).some((key) => key.startsWith('oidc.user:')),
    null,
    { timeout: 15_000 },
  );
}

setup('authenticate', async ({ page }) => {
  const token = process.env.TEST_ACCESS_TOKEN;
  if (token) await signInWithToken(page, token);
  else await signInWithPassword(page);

  await page.goto('/');
  await expect(page.getByTestId('app-sidebar')).toBeVisible({ timeout: 30_000 });
  await page.context().storageState({ path: AUTH_FILE });

  // The module specs need the workspace's apps, and WeldBooks a company.
  if (canSeed()) {
    await installApps();
    await ensureCompany();
  }
});
