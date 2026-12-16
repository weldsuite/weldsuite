import { describe, expect, it } from 'vitest';
import { canRenewDomain } from './domain-renewal';

describe('canRenewDomain', () => {
  it('offers renewal for registered Realtime Register domains', () => {
    expect(canRenewDomain({ registrar: 'realtimeregister', status: 'active' })).toBe(true);
    expect(canRenewDomain({ registrar: 'WeldSuite', status: 'expired' })).toBe(true);
  });

  it('never offers it for external or Cloudflare domains', () => {
    expect(canRenewDomain({ registrar: 'GoDaddy', status: 'active' })).toBe(false);
    expect(canRenewDomain({ registrar: 'cloudflare', status: 'active' })).toBe(false);
  });

  it('not for unfinished or cancelled domains', () => {
    expect(canRenewDomain({ registrar: 'realtimeregister', status: 'pending' })).toBe(false);
    expect(canRenewDomain({ registrar: 'realtimeregister', status: 'cancelled' })).toBe(false);
  });
});
