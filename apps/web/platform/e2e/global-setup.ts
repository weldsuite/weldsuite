import { isTestFixturesConfigured, testFixtures } from './helpers/test-fixtures-client';

/**
 * Runs once before the whole suite.
 *
 * When test-fixtures are configured, install the workspace apps once. A
 * fresh E2E workspace has zero apps, which makes AppAccessGuard redirect
 * every module route to home — so the module suite needs this up front.
 * Idempotent + non-fatal (a missing token / down app-api just logs).
 */
async function globalSetup(): Promise<void> {
  if (isTestFixturesConfigured()) {
    try {
      const { installed } = await testFixtures.installApps();
      console.log(`[global-setup] installed ${installed.length} workspace apps: ${installed.join(', ')}`);
    } catch (err) {
      console.warn(
        `[global-setup] installApps() failed (module routes may redirect to home): ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
}

export default globalSetup;
