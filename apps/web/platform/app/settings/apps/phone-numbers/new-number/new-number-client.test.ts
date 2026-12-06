import { describe, it, expect, vi } from 'vitest';
import type { NumberGroup } from '@weldsuite/app-api-client/schemas/phone-number-registration';

vi.mock('@/lib/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/i18n')>()),
  getLocale: () => 'en',
}));

import { defaultSearchCountry } from './new-number-client';
import { COUNTRIES } from './countries';
import { clearDraft, loadDraft, saveDraft, type PurchaseDraft } from './purchase-draft';
import { canLeaveStep } from './registration-flow';

describe('defaultSearchCountry', () => {
  it("uses the workspace's country when numbers can be bought there", () => {
    expect(defaultSearchCountry('NL')).toBe('NL');
    expect(defaultSearchCountry(' be ')).toBe('BE');
  });

  it('falls back to the United States otherwise', () => {
    expect(defaultSearchCountry(undefined)).toBe('US');
    expect(defaultSearchCountry(null)).toBe('US');
    expect(defaultSearchCountry('IN')).toBe('US');
  });
});

describe('the country list', () => {
  it('keeps the sixteen countries', () => {
    expect(COUNTRIES).toHaveLength(16);
    expect(COUNTRIES.map((c) => c.code)).toEqual(
      expect.arrayContaining(['NL', 'DE', 'BE', 'GB', 'US', 'FR', 'PL']),
    );
  });
});

describe('canLeaveStep', () => {
  const none = { identityId: null, identityType: null, addressId: null };
  const identityOnly = { identityId: 'vrid_1', identityType: 'personal' as const, addressId: null };
  const both = { identityId: 'vrid_1', identityType: 'personal' as const, addressId: 'vrad_1' };

  it('needs an identity to leave the identity step', () => {
    expect(canLeaveStep('identity', none, true, null)).toBe(false);
    expect(canLeaveStep('identity', identityOnly, true, null)).toBe(true);
  });

  it('needs an address of the identity to leave the address step', () => {
    expect(canLeaveStep('address', identityOnly, true, null)).toBe(false);
    expect(canLeaveStep('address', both, true, null)).toBe(true);
  });

  it('needs the documents to leave the documents step', () => {
    expect(canLeaveStep('documents', both, false, null)).toBe(false);
    expect(canLeaveStep('documents', both, true, null)).toBe(true);
  });

  it('needs a passed check to leave the check step', () => {
    expect(canLeaveStep('check', both, true, null)).toBe(false);
    expect(canLeaveStep('check', both, true, { ok: false, problems: [{ field: null, message: 'Missing' }] })).toBe(
      false,
    );
    expect(canLeaveStep('check', both, true, { ok: true })).toBe(true);
  });
});

describe('purchase draft', () => {
  const group: NumberGroup = {
    id: 'g1',
    skuId: 's1',
    numberType: 'local',
    areaName: 'Amsterdam',
    prefix: '20',
    features: ['voice'],
    monthlyPriceTokens: 250,
    firstChargeTokens: 120,
    registration: 'details',
    requirementId: 'r1',
    restrictionMessage: null,
  };
  const draft: PurchaseDraft = {
    country: 'NL',
    numberType: 'local',
    city: { id: 'c1', name: 'Amsterdam', areaId: 'a1', areaName: 'Amsterdam' },
    group,
    picked: { id: 'n1', number: '31201234567', groupId: 'g1' },
    reservation: { reservationId: 'res1', expiresAt: '2026-12-06T12:00:00Z' },
    identityId: 'vrid_1',
    identityType: 'business',
    addressId: 'vrad_1',
    onetimeDocumentId: null,
    serviceDescription: 'Customer support line',
    displayName: 'Support',
    step: 'confirm',
  };

  function memoryStorage() {
    const data = new Map<string, string>();
    return {
      setItem: (key: string, value: string) => void data.set(key, value),
      getItem: (key: string) => data.get(key) ?? null,
      removeItem: (key: string) => void data.delete(key),
    };
  }

  it('keeps what was filled in across the trip to a top-up checkout', () => {
    const storage = memoryStorage();
    saveDraft(draft, storage);
    expect(loadDraft(storage)).toEqual(draft);
  });

  it('forgets a cleared draft and reads a broken one as none', () => {
    const storage = memoryStorage();
    saveDraft(draft, storage);
    clearDraft(storage);
    expect(loadDraft(storage)).toBeNull();

    storage.setItem('weldcall-number-purchase-draft', '{not json');
    expect(loadDraft(storage)).toBeNull();
    storage.setItem('weldcall-number-purchase-draft', JSON.stringify({ country: 'NL' }));
    expect(loadDraft(storage)).toBeNull();
  });
});
