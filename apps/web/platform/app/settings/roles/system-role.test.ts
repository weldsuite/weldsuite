import { describe, expect, it } from 'vitest';
import { roleDisplayDescription, roleDisplayName } from './system-role';

const t = (key: string) => key;

describe('system role texts', () => {
  it('names and describes a built-in role in the language of the reader', () => {
    const role = { name: 'Admin', description: 'Stored in English', isSystemRole: true };
    expect(roleDisplayName(role, t)).toBe('sweep.settings.team.roles.admin');
    expect(roleDisplayDescription(role, t)).toBe('sweep.settings.roles.systemDescriptions.admin');
  });

  it("keeps a custom role's own texts, also when it is called Admin", () => {
    const role = { name: 'Admin', description: 'Ours', isSystemRole: false };
    expect(roleDisplayName(role, t)).toBe('Admin');
    expect(roleDisplayDescription(role, t)).toBe('Ours');
    expect(roleDisplayDescription({ name: 'Sales' }, t)).toBe('');
  });
});
