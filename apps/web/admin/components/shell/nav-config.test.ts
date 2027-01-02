import { describe, expect, it } from 'vitest';
import { getActiveArea, getNavAreas, isItemActive } from './nav-config';

/** Every href the navigation offers: area links and the items in their groups. */
function hrefs(): string[] {
  return getNavAreas().flatMap((area) => [area.href, ...area.groups.flatMap((group) => group.items.map((item) => item.href))]);
}

describe('getNavAreas', () => {
  it('offers every page of the console', () => {
    expect(hrefs()).toEqual(
      expect.arrayContaining([
        '/',
        '/access-requests',
        '/warmup',
        '/outbound-mail',
        '/licence',
        '/domain-pricing',
        '/weldforms',
        '/workspaces',
        '/users',
        '/resellers',
        '/plans',
        '/plans/new',
        '/activity',
        '/ad-results',
        '/staff',
        '/flags',
      ]),
    );
  });

  it('leaves no area empty', () => {
    for (const area of getNavAreas()) {
      expect(area.groups.flatMap((group) => group.items).length).toBeGreaterThan(0);
    }
  });

  it('lists Users right after Workspaces, in the rail and under Jump to', () => {
    const keys = getNavAreas().map((area) => area.key);
    expect(keys.indexOf('users')).toBe(keys.indexOf('workspaces') + 1);

    const jumpTo = getNavAreas()[0]!.groups[1]!.items.map((item) => item.href);
    expect(jumpTo.indexOf('/users')).toBe(jumpTo.indexOf('/workspaces') + 1);
  });
});

describe('getActiveArea', () => {
  it('finds the area of a nested page, and of a path it also matches', () => {
    expect(getActiveArea('/plans/new').key).toBe('billing');
    expect(getActiveArea('/activity').key).toBe('billing');
    expect(getActiveArea('/ad-results').key).toBe('billing');
    expect(getActiveArea('/domain-pricing').key).toBe('domain-pricing');
    expect(getActiveArea('/users').key).toBe('users');
    expect(getActiveArea('/users/usr_1').key).toBe('users');
  });

  it('falls back to Overview', () => {
    expect(getActiveArea('/nowhere').key).toBe('overview');
  });
});

describe('isItemActive', () => {
  it('matches exactly or a deeper page, never the root on another page', () => {
    expect(isItemActive('/plans', '/plans')).toBe(true);
    expect(isItemActive('/plans/plan_1', '/plans')).toBe(true);
    expect(isItemActive('/plans', '/')).toBe(false);
  });
});
