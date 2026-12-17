import { describe, expect, it } from 'vitest';
import { centsToPrice, isRegistrarPriceList, planPriceImport, type CatalogueRow } from './domain-pricing-import';

const com = { tld: 'com', currency: 'EUR', registration: 899, renewal: 949, transfer: 899 };

function row(overrides: Partial<CatalogueRow> = {}): CatalogueRow {
  return {
    id: 'dp_com',
    tld: 'com',
    registrationPrice: '8.99',
    renewalPrice: '12.00',
    transferPrice: '8.99',
    currency: 'EUR',
    ...overrides,
  };
}

describe('isRegistrarPriceList', () => {
  it('accepts the server answer', () => {
    expect(isRegistrarPriceList({ currency: 'EUR', ote: true, prices: [com, { ...com, tld: 'io', renewal: null, transfer: null }] })).toBe(true);
  });

  it('refuses anything else', () => {
    expect(isRegistrarPriceList(null)).toBe(false);
    expect(isRegistrarPriceList({ currency: 'EUR', prices: [] })).toBe(false);
    expect(isRegistrarPriceList({ currency: 'EUR', ote: false, prices: [{ ...com, registration: '8.99' }] })).toBe(false);
    expect(isRegistrarPriceList({ currency: 'EUR', ote: false, prices: [{ ...com, registration: -1 }] })).toBe(false);
  });
});

describe('centsToPrice', () => {
  it('writes numeric(10, 2) text', () => {
    expect(centsToPrice(899)).toBe('8.99');
    expect(centsToPrice(1000)).toBe('10.00');
    expect(centsToPrice(5)).toBe('0.05');
  });
});

describe('planPriceImport', () => {
  it('adds a new TLD with all three prices, renewal and transfer falling back to registration', () => {
    const plan = planPriceImport([com, { tld: '.IO', currency: 'eur', registration: 3500, renewal: null, transfer: null }], []);
    expect(plan.insert).toEqual([
      { tld: 'com', registrationPrice: '8.99', renewalPrice: '9.49', transferPrice: '8.99', currency: 'EUR', isPopular: true },
      { tld: 'io', registrationPrice: '35.00', renewalPrice: '35.00', transferPrice: '35.00', currency: 'EUR', isPopular: true },
    ]);
    expect(plan.update).toEqual([]);
  });

  it('updates registration and transfer on a known TLD, keeping its renewal price', () => {
    const plan = planPriceImport([{ ...com, registration: 999, transfer: 1099 }], [row()]);
    expect(plan.insert).toEqual([]);
    expect(plan.update).toEqual([
      { id: 'dp_com', tld: 'com', registrationPrice: '9.99', transferPrice: '10.99', currency: 'EUR' },
    ]);
  });

  it('leaves a TLD whose prices match alone', () => {
    const plan = planPriceImport([com], [row({ tld: '.com' })]);
    expect(plan).toEqual({ insert: [], update: [], unchanged: 1 });
  });

  it('replaces renewal too when the row was in another currency', () => {
    const plan = planPriceImport([com], [row({ currency: 'USD' })]);
    expect(plan.update).toEqual([
      { id: 'dp_com', tld: 'com', registrationPrice: '8.99', transferPrice: '8.99', currency: 'EUR', renewalPrice: '9.49' },
    ]);
  });

  it('skips free and repeated TLDs', () => {
    const plan = planPriceImport([com, { ...com, registration: 1 }, { ...com, tld: 'free', registration: 0 }], []);
    expect(plan.insert.map((r) => r.tld)).toEqual(['com']);
  });
});
