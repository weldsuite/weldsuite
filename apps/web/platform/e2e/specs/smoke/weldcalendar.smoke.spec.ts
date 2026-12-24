import { test } from '../../fixtures';
import { smokeRoute, type SmokeRoute } from '../../helpers/smoke';

const routes: SmokeRoute[] = [
  { path: '/weldcalendar' },
  { path: '/weldcalendar/events', expectedUrl: /\/weldcalendar$/ },
  { path: '/weldcalendar/scheduling' },
  { path: '/weldcalendar/scheduling/new' },
];

test.describe('WeldCalendar · smoke', () => {
  for (const route of routes) {
    test(`${route.path} loads with no console errors`, async ({ page }) => {
      await smokeRoute(page, route);
    });
  }
});
