/**
 * Full E2E spec: new-user signup + workspace creation (onboarding).
 *
 * Placement: `e2e/specs/unauth/` so it runs in the `chromium-unauth`
 * Playwright project (no saved session — starts as an anonymous visitor). The `testMatch` in playwright.config.ts picks it up automatically.
 *
 * What this covers:
 *   1. `/auth/register`  — WeldSuite's sign-up form over the OIDC provider
 *   2. Email OTP         — the verification code the test instance accepts
 *   3. `/onboarding`     — the four steps: profile, workspace, role, apps
 *   4. Provisioning      — real workspace + tenant-DB creation (~1–3 min)
 *   5. `/`              — assert an authenticated dashboard marker
 *   6. Teardown          — deletes the throwaway org + tenant DB via the
 *                          `/test-fixtures/teardown-workspace` endpoint (Part A).
 *
 * Prerequisites:
 *   - `.env.test` must have TEST_API_URL, TEST_FIXTURES_TOKEN, TEST_WORKSPACE_ID
 *     (so teardown can authenticate). The spec skips if any are absent.
 *   - TEST_SIGNUP_CODE: the email verification code a test install accepts for
 *     any `@example.com` address, so the spec never needs an inbox. The spec
 *     skips without it.
 */

import { test, expect } from '../../fixtures';
import { testFixtures, isTestFixturesConfigured } from '../../helpers/test-fixtures-client';

// ---------------------------------------------------------------------------
// Per-run identity
// ---------------------------------------------------------------------------

const stamp = Date.now();
const email = `weldsuite-e2e-${stamp}@example.com`;
// Password meets: 10+ chars, uppercase, lowercase, digit, symbol.
const password = `E2eTest!${stamp}`;
const signupCode = process.env.TEST_SIGNUP_CODE ?? '';
const orgName = `E2E Onboarding ${stamp}`;
const firstName = 'E2E';
const lastName = 'Tester';

// Captured after the org is created so afterAll can tear it down.
let createdOrgId: string | null = null;

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

test.describe('Onboarding — new-user signup + workspace creation', () => {
  // Skip gracefully when the test-fixtures infrastructure isn't wired (e.g.
  // a local dev machine without .env.test). This keeps CI green during rollout.
  test.beforeAll(() => {
    // Skipped: Seeds and cleans up through app-api /test-fixtures, so it needs TEST_API_URL, TEST_FIXTURES_TOKEN and TEST_WORKSPACE_ID.
    test.skip(
      !isTestFixturesConfigured() || !signupCode,
      'TEST_API_URL / TEST_FIXTURES_TOKEN / TEST_WORKSPACE_ID / TEST_SIGNUP_CODE not set — skipping onboarding teardown spec',
    );
  });

  // Real workspace provisioning takes up to 3 minutes. Add margin for
  // signup + wizard interaction on top.
  test.setTimeout(240_000);

  test('full signup → onboarding steps → dashboard', async ({ page }) => {
    // ------------------------------------------------------------------
    // 1. Sign-up page
    // ------------------------------------------------------------------

    // `/auth/register` starts the OIDC redirect; the provider sends the
    // browser back to `/auth/login?authRequest=…` and on to the sign-up form.
    await page.goto('/auth/register');

    await expect(page.locator('h1')).toContainText('Create an account', { timeout: 30_000 });

    // Fill registration fields.
    await page.locator('#firstName').fill(firstName);
    await page.locator('#lastName').fill(lastName);
    await page.locator('#email').fill(email);
    await page.locator('#password').fill(password);
    await page.locator('#confirmPassword').fill(password);

    // The Create Account button is disabled until the passwords match and meet
    // the provider's rules.
    const createAccountBtn = page.getByRole('button', { name: 'Create Account' });
    await expect(createAccountBtn).toBeEnabled({ timeout: 10_000 });

    await createAccountBtn.click();

    // ------------------------------------------------------------------
    // 2. Email verification (OTP)
    // ------------------------------------------------------------------

    // Wait for the transition to the OTP step (the component re-renders
    // in place; the URL stays /auth/register).
    await expect(page.locator('h1')).toContainText('Verify your email', {
      timeout: 30_000,
    });

    // The InputOTP component renders individual slot inputs. The
    // `[data-input-otp]` attribute is added to the root input (used by the
    // register page's auto-focus useEffect). Type into the OTP container.
    // Playwright types character-by-character into whichever slot has focus.
    const otpInput = page.locator('[data-input-otp]');
    await otpInput.focus();
    await otpInput.type(signupCode);

    // The onChange handler auto-clicks #verify-btn when the whole code is
    // entered. Wait for the redirect rather than clicking verify-btn manually
    // — but fall back to clicking it if the redirect hasn't started after 3 s.
    const verifyBtn = page.locator('#verify-btn');
    await Promise.race([
      page.waitForURL('/onboarding', { timeout: 30_000 }),
      verifyBtn
        .waitFor({ state: 'visible', timeout: 3_000 })
        .then(() => verifyBtn.click())
        .catch(() => {
          // verify-btn may not be separately clicked if auto-submit already fired
        }),
    ]);

    await page.waitForURL('/onboarding', { timeout: 30_000 });

    // ------------------------------------------------------------------
    // 3. The four setup steps: profile, workspace, role, apps.
    // ------------------------------------------------------------------

    // Profile: the name comes from the account just created.
    await expect(page.getByRole('heading', { name: 'Set up your profile' })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('#firstName')).toHaveValue(firstName);
    await expect(page.locator('#lastName')).toHaveValue(lastName);
    await page.getByTestId('onboarding-continue-btn').click();

    // Workspace: name, team size and referral are required; the country is
    // suggested.
    await expect(page.getByRole('heading', { name: 'Set up your workspace' })).toBeVisible();
    const workspaceContinue = page.getByTestId('onboarding-continue-btn');
    await expect(workspaceContinue).toBeDisabled();
    await page.locator('#organizationName').fill('   ');
    await page.locator('#organizationName').fill(orgName);
    await page.locator('#organizationSize').click();
    await page.getByRole('option', { name: '2–10 people' }).click();
    await page.locator('#referralSource').fill('E2E');
    await expect(workspaceContinue).toBeEnabled();
    await workspaceContinue.click();

    // Role: one choice.
    await expect(page.getByRole('heading', { name: 'Tell us about your role' })).toBeVisible();
    await page.getByTestId('onboarding-role-btn').filter({ hasText: 'Sales' }).click();
    await page.getByTestId('onboarding-continue-btn').click();

    // Apps: a workspace needs at least one, so the picker comes preselected.
    await expect(page.getByRole('heading', { name: 'Choose your apps' })).toBeVisible();
    const getStartedBtn = page.getByTestId('onboarding-get-started-btn');
    await expect(getStartedBtn).toBeEnabled();

    // Verify the payload before allowing real provisioning.
    const completeRequest = page.waitForRequest((request) =>
      request.url().includes('/onboarding/complete') && request.method() === 'POST');
    await getStartedBtn.click();
    const payload = (await completeRequest).postDataJSON();
    expect(payload.organizationName).toBe(orgName);
    expect(payload.selectedApps.length).toBeGreaterThan(0);
    expect(payload).toMatchObject({ organizationSize: '2-10', referralSource: 'E2E', role: 'sales' });

    // ------------------------------------------------------------------
    // 4. Provisioning screen + dashboard redirect
    // ------------------------------------------------------------------

    // The page shows a provisioning screen ("Setting up <name>") while the DB
    // spins up. This can take up to 3 minutes.
    await expect(
      page.getByRole('heading', { name: `Setting up ${orgName}` }),
    ).toBeVisible({ timeout: 15_000 });

    // Confirm the first provisioning step label is visible.
    await expect(page.getByText('Creating your database')).toBeVisible();

    // Wait for the hard redirect to the new workspace's home. The provisioning
    // hook polls /onboarding/database-status and, when done, opens
    // `/w/{orgId}/`, which the shell swaps for `/w/{slug}/` (FE-013).
    await page.waitForURL(/\/w\/[^/]+\/$/, { timeout: 200_000 });

    // Capture the workspace's organization id for teardown from the answer to
    // the `/onboarding/complete` request above.
    const completeResponse = await (await completeRequest).response();
    const completed = (await completeResponse?.json().catch(() => null)) as {
      data?: { clerkOrgId?: string | null; workspaceId?: string | null };
    } | null;
    createdOrgId = completed?.data?.clerkOrgId ?? completed?.data?.workspaceId ?? null;

    test.info().annotations.push({
      type: 'created-org-id',
      description: createdOrgId ?? '(not captured)',
    });

    // Confirm the signed-in session: oidc-client-ts keeps it in localStorage.
    // We check that rather than a specific testid because the dashboard
    // sidebar (data-testid="app-sidebar") only mounts on module routes — the
    // home route renders a different shell (same pattern as auth.setup.ts).
    await page.waitForFunction(
      () => Object.keys(window.localStorage).some((key) => key.startsWith('oidc.user:')),
      null,
      { timeout: 30_000 },
    );
  });

  // --------------------------------------------------------------------------
  // Teardown: remove the throwaway workspace + tenant DB.
  // Best-effort — a failure here must NOT mask a real test failure above.
  // --------------------------------------------------------------------------

  test.afterAll(async () => {
    if (!createdOrgId) {
      // Either the test was skipped or provisioning failed before we could
      // capture the org id. Nothing to clean up.
      return;
    }

    try {
      await testFixtures.teardownWorkspace(createdOrgId);
    } catch (err) {
      // Log but do not rethrow — teardown failure is a warning, not a test
      // failure. The CI alert channel + Playwright report will surface it.
      console.warn(
        `[onboarding-e2e] afterAll teardownWorkspace(${createdOrgId}) failed:`,
        err instanceof Error ? err.message : String(err),
      );
    }
  });
});
