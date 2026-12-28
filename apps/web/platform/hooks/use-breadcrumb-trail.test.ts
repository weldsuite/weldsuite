import { describe, expect, it } from 'vitest';
import { pageSegments } from './use-breadcrumb-trail';

const sidebar = new Map([
  ['/weldcrm/analytics', 'Analytics'],
  ['/weldads', 'Campaigns'],
]);
const labels = (key: string) => ({ settings: 'Settings' })[key];
const trail = (matches: Parameters<typeof pageSegments>[0], module = 'WeldCRM') =>
  pageSegments(matches, sidebar, labels as never, module).map((segment) => segment.label);

describe('pageSegments', () => {
  it('names a page by its sidebar entry when its route has no name', () => {
    expect(trail([{ pathname: '/weldcrm' }, { pathname: '/weldcrm/analytics/' }])).toEqual(['Analytics']);
  });

  it('names a module index page', () => {
    expect(trail([{ pathname: '/weldads' }, { pathname: '/weldads/' }], 'WeldAds')).toEqual(['Campaigns']);
  });

  it('prefers the loaded record, then the name on the route', () => {
    expect(
      trail([
        { pathname: '/weldcrm' },
        { pathname: '/weldcrm/settings', staticData: { breadcrumb: { labelKey: 'settings' as never } } },
        { pathname: '/weldcrm/settings/x', loaderData: { breadcrumbLabel: 'Acme' } },
      ]),
    ).toEqual(['Settings', 'Acme']);
  });

  it('leaves out a page nobody named, a hidden one and a repeated name', () => {
    expect(trail([{ pathname: '/weldcrm' }, { pathname: '/weldcrm/com_123' }])).toEqual([]);
    expect(
      trail([{ pathname: '/weldcrm/analytics', staticData: { breadcrumb: { hidden: true } } }]),
    ).toEqual([]);
    expect(
      trail([{ pathname: '/weldcrm/analytics' }, { pathname: '/weldcrm/analytics/' }]),
    ).toEqual(['Analytics']);
    expect(trail([{ pathname: '/weldcrm/analytics' }], 'Analytics')).toEqual([]);
  });
});
