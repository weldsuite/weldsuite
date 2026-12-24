import { expect, test } from '../../fixtures';
import { smokeRoute } from '../../helpers/smoke';

const routes = [
  '/weldcalendar',
  '/weldcalendar/scheduling',
  '/weldcalendar/scheduling/new',
];

/** Routes that send you on to another page. */
const redirects = [
  { path: '/weldcalendar/events', to: /\/weldcalendar$/ },
];

test.describe('WeldCalendar · smoke', () => {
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
