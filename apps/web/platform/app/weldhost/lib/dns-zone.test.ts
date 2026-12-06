import { describe, expect, it } from 'vitest';
import { isManagedDnsProvider, isManagedDnsZone } from './dns-zone';

describe('isManagedDnsProvider', () => {
  it('manages Hetzner zones', () => {
    expect(isManagedDnsProvider('hetzner')).toBe(true);
  });

  it('leaves other zones alone', () => {
    expect(isManagedDnsProvider('cloudflare')).toBe(false);
    expect(isManagedDnsProvider('custom')).toBe(false);
    expect(isManagedDnsProvider(null)).toBe(false);
    expect(isManagedDnsProvider(undefined)).toBe(false);
  });
});

describe('isManagedDnsZone', () => {
  it('needs a managed provider and a zone at it', () => {
    expect(isManagedDnsZone({ provider: 'hetzner', externalZoneId: 'example.com' })).toBe(true);
  });

  it('skips a zone row with nothing at the provider yet', () => {
    expect(isManagedDnsZone({ provider: 'hetzner', externalZoneId: null })).toBe(false);
    expect(isManagedDnsZone({ provider: 'hetzner', externalZoneId: '' })).toBe(false);
  });

  it('skips unmanaged providers and missing zones', () => {
    expect(isManagedDnsZone({ provider: 'cloudflare', externalZoneId: 'cf_1' })).toBe(false);
    expect(isManagedDnsZone(null)).toBe(false);
    expect(isManagedDnsZone(undefined)).toBe(false);
  });
});
