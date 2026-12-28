import { describe, expect, it } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import type { DnsRecordLock } from '@/hooks/queries/use-host-queries';
import {
  daysUntilExpiry,
  expiredLabel,
  isDomainExpired,
  lockReasonText,
  registrarInSentence,
  registrarLabel,
  zoneStatusLabel,
} from './domain-text';

const th = en.host;
const NOW = Date.parse('2026-12-01T12:00:00Z');

describe('domain texts', () => {
  it('names a registrar, and calls an unknown one by what it is', () => {
    expect(registrarLabel('GoDaddy', th)).toBe('GoDaddy');
    expect(registrarLabel('external', th)).toBe(th.domainDetail.otherRegistrar);
    expect(registrarInSentence('GoDaddy', th)).toBe('GoDaddy');
    expect(registrarInSentence('external', th)).toBe(th.domainDetail.yourRegistrar);
    expect(registrarInSentence(null, th)).toBe(th.domainDetail.yourRegistrar);
  });

  it('translates the zone status and leaves an unknown one readable', () => {
    expect(zoneStatusLabel('active', th)).toBe(th.domainsList.statusActive);
    expect(zoneStatusLabel('error', th)).toBe(th.domainDetail.zoneError);
    expect(zoneStatusLabel('moved', th)).toBe('moved');
  });

  it('explains a lock in the user’s language, and keeps a reason somebody typed', () => {
    const lock = (over: object) => ({ source: 'weldmail', purpose: 'mx', reason: 'Stored in English', ...over }) as DnsRecordLock;
    expect(lockReasonText(lock({}), th)).toBe(th.domainDetail.lockMx);
    expect(lockReasonText(lock({ source: 'user' }), th)).toBe('Stored in English');
    expect(lockReasonText(lock({ purpose: 'something-new' }), th)).toContain('WeldMail');
  });

  it('counts a domain as expired from the moment its date passes', () => {
    expect(isDomainExpired({ expiresAt: '2026-12-01T11:00:00Z' }, NOW)).toBe(true);
    expect(isDomainExpired({ expiresAt: '2026-12-01T13:00:00Z' }, NOW)).toBe(false);
    expect(isDomainExpired({ status: 'expired', expiresAt: null }, NOW)).toBe(true);
    expect(isDomainExpired({ status: 'active', expiresAt: null }, NOW)).toBe(false);
  });

  it('counts whole days, without a first day of "0 days ago"', () => {
    expect(daysUntilExpiry('2026-12-11T12:00:00Z', NOW)).toBe(10);
    expect(daysUntilExpiry('2026-12-01T06:00:00Z', NOW)).toBe(0);
    expect(daysUntilExpiry('2026-11-28T11:00:00Z', NOW)).toBe(-3);
    expect(daysUntilExpiry(null, NOW)).toBeNull();
    expect(daysUntilExpiry('no date', NOW)).toBeNull();
    expect(expiredLabel(0, th)).toBe(th.domainsList.statusExpired);
    expect(expiredLabel(-3, th)).toBe(th.domainDetail.expiredDaysAgo.replace('{days}', '3'));
  });
});
