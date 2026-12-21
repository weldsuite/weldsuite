import { describe, expect, it } from 'vitest';

import { getPermissionApp } from './apps';
import { hasAppPermission } from './app-scope';
import { appStoreListing } from './app-store';
import { SYSTEM_ROLES, getAllPermissionKeys } from './catalog';

describe('WeldInsights (ADR EVT-023)', () => {
  it('is an app with one object, the dashboard', () => {
    expect(getPermissionApp('weldinsights')?.objects).toEqual(['dashboards']);
    expect(getAllPermissionKeys()).toContain('dashboards:read');
  });

  it('is listed in the App Store, as a plain productivity app on every plan', () => {
    const listing = appStoreListing('weldinsights');
    expect(listing?.path).toBe('/weldinsights');
    expect(listing?.requiresApproval).toBeUndefined();
    // Says plainly how it differs from WeldPanel.
    expect(listing?.overview).toContain('WeldPanel');
  });

  it('lets every system role open the dashboard, in WeldInsights only', () => {
    for (const role of ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER']) {
      const subject = { permissions: SYSTEM_ROLES[role]?.permissions ?? [] };
      expect(hasAppPermission(subject, 'dashboards:read', 'weldinsights'), role).toBe(true);
    }
    expect(SYSTEM_ROLES.MEMBER?.permissions).not.toContain('dashboards:read');
    // The grant opens no other app's analytics.
    const viewer = { permissions: ['weldinsights:dashboards:read'] };
    expect(hasAppPermission(viewer, 'analytics:read', 'weldcrm')).toBe(false);
  });
});
