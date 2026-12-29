import { describe, expect, it } from 'vitest';

import { SYSTEM_ROLES, getAllPermissionKeys } from './catalog';
import { hasPermission } from './engine';

/**
 * What the WeldBooks server and screens ask for on fiscal periods, annual
 * reports, VAT returns, ICP declarations and exchange rates.
 */
const CHANGES = ['reports:create', 'reports:update', 'reports:delete'];

describe('WeldBooks report grants', () => {
  it('can all be given to a role', () => {
    expect(getAllPermissionKeys()).toEqual(expect.arrayContaining(['reports:read', ...CHANGES]));
  });

  it('let owners and admins close periods, make annual reports and file VAT returns', () => {
    for (const role of ['OWNER', 'ADMIN']) {
      const permissions = SYSTEM_ROLES[role]?.permissions ?? [];
      for (const key of CHANGES) expect(hasPermission(permissions, key), `${role} ${key}`).toBe(true);
    }
  });

  it('leave members and viewers with reading only', () => {
    for (const role of ['MEMBER', 'VIEWER']) {
      const permissions = SYSTEM_ROLES[role]?.permissions ?? [];
      expect(hasPermission(permissions, 'reports:read'), role).toBe(true);
      for (const key of CHANGES) expect(hasPermission(permissions, key), `${role} ${key}`).toBe(false);
    }
  });
});
