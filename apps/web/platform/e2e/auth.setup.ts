import { test as setup, expect } from '@playwright/test';
import path from 'node:path';

const authFile = path.join(__dirname, '.auth/user.json');

setup('authenticate', async ({ page }) => {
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

  // Save the authenticated state
  await page.context().storageState({ path: authFile });
});
