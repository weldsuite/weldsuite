/**
 * Comprehensive smoke spec for WeldMail — every authenticated route
 * in the module.
 */

import { expect, test } from '../../fixtures';
import { smokeRoute } from '../../helpers/smoke';

const routes = [
  '/weldmail',
  '/weldmail/ai/smart-reply',
  '/weldmail/ai/summary',
  '/weldmail/domains',
  '/weldmail/inbox',
  '/weldmail/inbox/compose',
  '/weldmail/scheduled',
  '/weldmail/search',
  '/weldmail/setup',
];

/** Routes that send you on to another page. */
const redirects = [
  // To the last mailbox, or to setup when there is none.
  { path: '/weldmail/snoozed', to: /\/weldmail\/(setup|[^/]+\/snoozed)$/ },
];

test.describe('WeldMail · smoke', () => {
  for (const path of routes) {
    test(`${path} loads with no console errors`, async ({ page }) => {
      await smokeRoute(page, { path });
    });
  }

  for (const { path, to } of redirects) {
    test(`${path} redirects with no console errors`, async ({ page }) => {
      await smokeRoute(page, { path, expectedUrl: to });
      await expect(page).toHaveURL(to);
    });
  }
});
