import { describe, expect, it } from 'vitest';

import { getAppsForObject } from './apps';
import { hasAppPermission } from './app-scope';
import { ANALYTICS_MAIN_OBJECTS, SYSTEM_ROLES } from './catalog';

const ANALYTICS_APPS = Object.keys(ANALYTICS_MAIN_OBJECTS);

function analyticsApps(role: string): string[] {
  const permissions = SYSTEM_ROLES[role]?.permissions ?? [];
  return ANALYTICS_APPS.filter((app) => hasAppPermission({ permissions }, 'analytics:read', app));
}

describe('app analytics grants (ADR EVT-023)', () => {
  it('registers analytics in exactly the apps with an overview', () => {
    expect([...getAppsForObject('analytics')].sort()).toEqual([...ANALYTICS_APPS].sort());
    for (const app of ['welddrive', 'weldhost', 'weldpass', 'weldsheets', 'welddocs', 'weldboard', 'weldslides', 'weldphotos', 'weldpanel']) {
      expect(getAppsForObject('analytics')).not.toContain(app);
    }
  });

  it('lists main objects each app really has', () => {
    for (const [app, objects] of Object.entries(ANALYTICS_MAIN_OBJECTS)) {
      for (const object of objects) expect(getAppsForObject(object), `${app} ${object}`).toContain(app);
    }
  });

  it('never grants the unqualified analytics:read, which would open every app', () => {
    for (const role of ['ADMIN', 'MEMBER', 'VIEWER']) {
      expect(SYSTEM_ROLES[role]?.permissions).not.toContain('analytics:read');
    }
  });

  it('gives each role the overviews of the apps whose records it reads', () => {
    expect(analyticsApps('OWNER')).toEqual(ANALYTICS_APPS);
    expect(analyticsApps('ADMIN')).toEqual(ANALYTICS_APPS);

    const member = analyticsApps('MEMBER');
    for (const app of ['weldcrm', 'weldbooks', 'welddesk', 'weldflow', 'weldmail', 'weldsocial', 'weldforms']) {
      expect(member).toContain(app);
    }
    // A member's HR is their own record: no HR numbers.
    expect(member).not.toContain('weldhr');

    const viewer = analyticsApps('VIEWER');
    expect(viewer).toContain('weldcrm');
    expect(viewer).toContain('weldsocial');
    expect(viewer).not.toContain('weldhr');
  });

  it('keeps a role without the records out of the overview', () => {
    const permissions = SYSTEM_ROLES.MEMBER?.permissions ?? [];
    expect(hasAppPermission({ permissions, denies: ['weldcrm:analytics:read'] }, 'analytics:read', 'weldcrm')).toBe(false);
  });
});
