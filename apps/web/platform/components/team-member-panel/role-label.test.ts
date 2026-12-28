import { describe, expect, it } from 'vitest';
import { memberRoleValue } from './role-label';

const roles = [
  { id: 'role_admin', name: 'Admin', isSystemRole: true },
  { id: 'role_sales', name: 'Sales team', isSystemRole: false },
];

describe('memberRoleValue (TASK-979)', () => {
  it('is the tier for someone who carries the id of a system role', () => {
    expect(memberRoleValue({ role: 'MEMBER', roleId: 'role_admin' }, roles)).toBe('ADMIN');
  });

  it('is the id for a custom role, also while the roles still load', () => {
    expect(memberRoleValue({ role: 'MEMBER', roleId: 'role_sales' }, roles)).toBe('role_sales');
    expect(memberRoleValue({ role: 'MEMBER', roleId: 'role_sales' }, [])).toBe('role_sales');
  });

  it('is the tier without a role id, and Member without either', () => {
    expect(memberRoleValue({ role: 'VIEWER', roleId: null }, roles)).toBe('VIEWER');
    expect(memberRoleValue(null, roles)).toBe('MEMBER');
  });
});
