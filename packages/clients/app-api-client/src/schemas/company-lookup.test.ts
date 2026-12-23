import { describe, expect, it } from 'vitest';
import { companyRegisterDetailsSchema, kvkSearchSchema, looksLikeVatNumber } from './company-lookup';

describe('looksLikeVatNumber', () => {
  it('accepts EU VAT numbers as people type them', () => {
    expect(looksLikeVatNumber('NL123456789B01')).toBe(true);
    expect(looksLikeVatNumber('be 0123.456.789')).toBe(true);
    expect(looksLikeVatNumber('DE 123 456 789')).toBe(true);
  });

  it('leaves company names and KvK numbers to the KvK search', () => {
    expect(looksLikeVatNumber('Acme')).toBe(false);
    expect(looksLikeVatNumber('68750110')).toBe(false);
    expect(looksLikeVatNumber('Test BV')).toBe(false);
  });

  it('leaves names with a number in them to the KvK search', () => {
    expect(looksLikeVatNumber('Studio 54')).toBe(false);
    expect(looksLikeVatNumber('Hotel 1890')).toBe(false);
    expect(looksLikeVatNumber('Bureau 7')).toBe(false);
    // A real prefix, but a name after it.
    expect(looksLikeVatNumber('De Vries 1234567')).toBe(false);
  });

  it('knows the VAT number shapes with letters in them', () => {
    expect(looksLikeVatNumber('ATU12345678')).toBe(true);
    expect(looksLikeVatNumber('IE1234567WA')).toBe(true);
    expect(looksLikeVatNumber('EL123456789')).toBe(true);
  });
});

describe('company lookup schemas', () => {
  it('read what the server answers', () => {
    expect(
      kvkSearchSchema.parse({
        available: true,
        results: [{ kvkNumber: '68750110', branchNumber: null, name: 'Test BV Donald', kind: 'rechtspersoon', street: null, city: null }],
      }).results[0]?.name,
    ).toBe('Test BV Donald');
    const details = companyRegisterDetailsSchema.parse({
      source: 'kvk',
      name: 'Test BV Donald',
      tradingName: null,
      registrationNumber: '68750110',
      branchNumber: '000037178598',
      vatNumber: null,
      legalForm: 'Besloten vennootschap',
      industry: 'Teelt van appels en peren',
      sbiActivities: [{ code: '01241', description: 'Teelt van appels en peren', main: true }],
      website: null,
      employeeCount: '1',
      foundationDate: '2017-05-19',
      address: { line1: 'Hizzaarderlaan 3-A', street: 'Hizzaarderlaan', houseNumber: '3-A', postalCode: '8823SJ', city: 'Lollum', country: 'NL' },
    });
    expect(details.address?.city).toBe('Lollum');
  });
});
