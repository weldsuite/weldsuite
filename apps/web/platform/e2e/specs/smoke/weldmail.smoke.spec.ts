/**
 * Comprehensive smoke spec for WeldMail — every authenticated route
 * in the module.
 */

import { test } from '../../fixtures';
import { smokeRoute, type SmokeRoute } from '../../helpers/smoke';

const routes: SmokeRoute[] = [
  { path: '/weldmail' },
  { path: '/weldmail/ai/smart-reply' },
  { path: '/weldmail/ai/summary' },
  { path: '/weldmail/domains' },
  { path: '/weldmail/inbox' },
  { path: '/weldmail/inbox/compose' },
  { path: '/weldmail/scheduled' },
  { path: '/weldmail/search' },
  { path: '/weldmail/setup' },
  // Forwards to the last mailbox, or to setup when there is none.
  { path: '/weldmail/snoozed', expectedUrl: /\/weldmail\/(setup|[^/]+\/snoozed)$/ },
];

test.describe('WeldMail · smoke', () => {
  for (const route of routes) {
    test(`${route.path} loads with no console errors`, async ({ page }) => {
      await smokeRoute(page, route);
    });
  }
});
