import { describe, expect, it } from 'vitest';
import {
  daysLeftText,
  isLicenceStatus,
  licenceFormState,
  licenceStateVariant,
  modulesText,
  parseLicenceApply,
  seatsText,
  type LicenceStatus,
} from './licence';

const details = {
  id: 'lic_1',
  keyId: 'k1',
  customer: 'Acme BV',
  edition: 'enterprise',
  seats: 25,
  modules: '*' as const,
  support: 'premium',
  lts: true,
  issuedAt: '2026-12-05T00:00:00Z',
  notBefore: '2026-12-05T00:00:00Z',
  expiresAt: '2027-12-05T00:00:00Z',
  readOnlyAt: '2028-01-04T00:00:00Z',
};

const status: LicenceStatus = {
  state: 'valid',
  source: 'database',
  licence: details,
  daysLeft: 12,
  seatsUsed: 9,
  updatedAt: '2026-12-05T10:00:00Z',
  updatedBy: 'admin@example.com',
};

describe('isLicenceStatus', () => {
  it('accepts a community install and a full licence', () => {
    expect(
      isLicenceStatus({ state: 'community', source: 'none', licence: null, daysLeft: null, seatsUsed: 3, updatedAt: null, updatedBy: null }),
    ).toBe(true);
    expect(isLicenceStatus(status)).toBe(true);
    expect(isLicenceStatus({ ...status, licence: { ...details, seats: null, modules: ['weldcrm', 'welddesk'] } })).toBe(true);
  });

  it('refuses answers the page cannot read', () => {
    expect(isLicenceStatus(null)).toBe(false);
    expect(isLicenceStatus([])).toBe(false);
    expect(isLicenceStatus({ ...status, state: 'suspended' })).toBe(false);
    expect(isLicenceStatus({ ...status, source: 'file' })).toBe(false);
    expect(isLicenceStatus({ ...status, seatsUsed: '9' })).toBe(false);
    expect(isLicenceStatus({ ...status, seatsUsed: -1 })).toBe(false);
    expect(isLicenceStatus({ ...status, licence: { ...details, modules: 'all' } })).toBe(false);
    expect(isLicenceStatus({ ...status, licence: { ...details, modules: [1] } })).toBe(false);
    expect(isLicenceStatus({ ...status, licence: { ...details, lts: 'yes' } })).toBe(false);
    expect(isLicenceStatus({ ...status, licence: { ...details, expiresAt: undefined } })).toBe(false);
  });
});

describe('parseLicenceApply', () => {
  it('trims the token and the reason', () => {
    expect(parseLicenceApply({ token: '  wsl1.abc.def\n', reason: '  renewal 2027 ' })).toEqual({
      ok: true,
      data: { token: 'wsl1.abc.def', reason: 'renewal 2027' },
    });
  });

  it('wants the wsl1. prefix', () => {
    expect(parseLicenceApply({ token: 'eyJhbGciOi', reason: 'renewal' })).toEqual({
      ok: false,
      error: 'A licence token starts with wsl1.',
    });
    expect(parseLicenceApply({ token: '   ', reason: 'renewal' })).toMatchObject({ ok: false });
  });

  it('wants a reason of 3 characters', () => {
    expect(parseLicenceApply({ token: 'wsl1.abc', reason: ' ab ' })).toEqual({
      ok: false,
      error: 'Give a reason of at least 3 characters.',
    });
  });

  it('refuses anything that is not text, and an oversized token', () => {
    expect(parseLicenceApply({ token: 5, reason: 'renewal' })).toMatchObject({ ok: false });
    expect(parseLicenceApply({ token: 'wsl1.abc' })).toMatchObject({ ok: false });
    expect(parseLicenceApply(null)).toMatchObject({ ok: false });
    expect(parseLicenceApply({ token: `wsl1.${'a'.repeat(20_000)}`, reason: 'renewal' })).toMatchObject({ ok: false });
  });
});

describe('formatting', () => {
  it('writes seats against the cap, or as unlimited', () => {
    expect(seatsText(9, 25)).toBe('9 of 25');
    expect(seatsText(1200, null)).toBe('1,200 (unlimited)');
  });

  it('writes modules as every module or the list', () => {
    expect(modulesText('*')).toBe('Every module');
    expect(modulesText(['weldcrm', 'welddesk'])).toBe('weldcrm, welddesk');
    expect(modulesText([])).toBe('—');
  });

  it('writes days left with the right plural, and a dash without a countdown', () => {
    expect(daysLeftText(12)).toBe('12 days');
    expect(daysLeftText(1)).toBe('1 day');
    expect(daysLeftText(0)).toBe('0 days');
    expect(daysLeftText(-3)).toBe('0 days');
    expect(daysLeftText(null)).toBe('—');
  });

  it('colours the state', () => {
    expect(licenceStateVariant('valid')).toBe('success');
    expect(licenceStateVariant('grace')).toBe('warning');
    expect(licenceStateVariant('expired')).toBe('destructive');
    expect(licenceStateVariant('community')).toBe('secondary');
  });
});

describe('licenceFormState', () => {
  it('closes the form for an environment licence, whoever is looking', () => {
    expect(licenceFormState('environment', true)).toBe('environment');
    expect(licenceFormState('environment', false)).toBe('environment');
  });

  it('opens it for staff who can write, and shows viewers the page read-only', () => {
    expect(licenceFormState('database', true)).toBe('open');
    expect(licenceFormState('none', true)).toBe('open');
    expect(licenceFormState('none', false)).toBe('viewer');
  });
});
