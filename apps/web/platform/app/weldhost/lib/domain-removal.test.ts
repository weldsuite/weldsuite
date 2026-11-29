import { describe, expect, it } from 'vitest';
import { canRemoveDomain } from './domain-removal';

describe('canRemoveDomain', () => {
  it('allows domains brought in from another registrar', () => {
    expect(canRemoveDomain({ registrar: 'GoDaddy', status: 'active' })).toBe(true);
  });

  it('allows pending and cancelled domains', () => {
    expect(canRemoveDomain({ registrar: 'WeldSuite', status: 'pending' })).toBe(true);
    expect(canRemoveDomain({ registrar: null, status: 'cancelled' })).toBe(true);
  });

  it('keeps registered, paid domains out', () => {
    expect(canRemoveDomain({ registrar: 'WeldSuite', status: 'active' })).toBe(false);
    expect(canRemoveDomain({ registrar: null, status: 'expired' })).toBe(false);
  });
});
