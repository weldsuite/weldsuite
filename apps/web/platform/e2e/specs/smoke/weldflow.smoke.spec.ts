/**
 * Comprehensive smoke spec for WeldFlow — every authenticated route
 * in the module.
 */

import { test } from '../../fixtures';
import { smokeRoute, type SmokeRoute } from '../../helpers/smoke';

const routes: SmokeRoute[] = [
  { path: '/weldflow' },
  { path: '/weldflow/analytics' },
  { path: '/weldflow/analytics/builder' },
  { path: '/weldflow/files' },
  { path: '/weldflow/intake' },
  { path: '/weldflow/intake/roadmap' },
  { path: '/weldflow/my-tasks', expectedUrl: /\/weldflow$/ },
  { path: '/weldflow/projects' },
  { path: '/weldflow/reviews' },
  { path: '/weldflow/whiteboard' },
  { path: '/weldflow/workload' },
  { path: '/weldflow/workload/capacity' },
];

test.describe('WeldFlow · smoke', () => {
  for (const route of routes) {
    test(`${route.path} loads with no console errors`, async ({ page }) => {
      await smokeRoute(page, route);
    });
  }
});
