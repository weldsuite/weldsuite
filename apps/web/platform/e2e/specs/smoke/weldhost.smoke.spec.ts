import { expect, test } from '../../fixtures';
import { smokeRoute } from '../../helpers/smoke';

const routes = [
  '/weldhost',
  '/weldhost/domains',
  '/weldhost/domains/purchase/cancel',
  '/weldhost/domains/purchase/success',
];

/** Routes that send you on to another page. */
const redirects = [
  // Both go to the list where the edition can't sell domains.
  { path: '/weldhost/domains/register', to: /\/weldhost\/domains(\/register)?$/ },
  { path: '/weldhost/domains/search', to: /\/weldhost\/domains(\/search)?$/ },
];

test.describe('WeldHost · smoke', () => {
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
