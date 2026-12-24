import { test } from '../../fixtures';
import { smokeRoute, type SmokeRoute } from '../../helpers/smoke';

const routes: SmokeRoute[] = [
  { path: '/weldhost' },
  { path: '/weldhost/domains' },
  { path: '/weldhost/domains/purchase/cancel' },
  { path: '/weldhost/domains/purchase/success' },
  // Both are sent to the list where the edition can't sell domains.
  { path: '/weldhost/domains/register', expectedUrl: /\/weldhost\/domains(\/register)?$/ },
  { path: '/weldhost/domains/search', expectedUrl: /\/weldhost\/domains(\/search)?$/ },
];

test.describe('WeldHost · smoke', () => {
  for (const route of routes) {
    test(`${route.path} loads with no console errors`, async ({ page }) => {
      await smokeRoute(page, route);
    });
  }
});
