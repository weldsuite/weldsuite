/**
 * Comprehensive smoke spec for WeldFlow — every authenticated route
 * in the module.
 */

import { expect, test } from '../../fixtures';
import { smokeRoute } from '../../helpers/smoke';

const routes = [
  '/weldflow',
  '/weldflow/analytics',
  '/weldflow/analytics/builder',
  '/weldflow/files',
  '/weldflow/intake',
  '/weldflow/intake/roadmap',
  '/weldflow/projects',
  '/weldflow/reviews',
  '/weldflow/whiteboard',
  '/weldflow/workload',
  '/weldflow/workload/capacity',
];

/** Routes that send you on to another page. */
const redirects = [
  { path: '/weldflow/my-tasks', to: /\/weldflow$/ },
];

test.describe('WeldFlow · smoke', () => {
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
