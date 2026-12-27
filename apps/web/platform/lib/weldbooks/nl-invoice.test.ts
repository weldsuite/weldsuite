import { describe, expect, it } from 'vitest';
import { korActiveOn, nlComplianceNotices, switchedKor } from './nl-invoice';

const kor = { enabled: true, startDate: '2026-01-01', endDate: '2026-10-01' };
const entity = { jurisdictionCode: 'NL', jurisdictionSettings: { kor } };
const invoice = (overrides: object = {}) =>
  ({ issueDate: '2026-05-01T00:00:00.000Z', taxTotal: '0.00', taxBreakdown: [], ...overrides }) as Parameters<typeof nlComplianceNotices>[1];

describe('korActiveOn', () => {
  it('runs from the start date until the end date', () => {
    expect(korActiveOn(kor, '2025-12-31')).toBe(false);
    expect(korActiveOn(kor, '2026-01-01')).toBe(true);
    expect(korActiveOn(kor, '2026-09-30')).toBe(true);
    expect(korActiveOn(kor, '2026-10-01')).toBe(false);
    expect(korActiveOn({ enabled: true }, '2026-01-01')).toBe(true);
    expect(korActiveOn(undefined, '2026-01-01')).toBe(false);
  });
});

describe('switchedKor', () => {
  it('keeps the period it was on for, and its limit', () => {
    const on = switchedKor({ turnoverLimit: 25000 }, true, '2026-03-01');
    expect(on).toEqual({ enabled: true, startDate: '2026-03-01', endDate: null, turnoverLimit: 25000 });
    expect(switchedKor(on, false, '2026-06-01')).toEqual({ ...on, endDate: '2026-06-01' });
  });

  it('leaves nothing on when it is switched off before it started', () => {
    expect(switchedKor({ enabled: true, startDate: '2026-06-01' }, false, '2026-06-01').enabled).toBe(false);
  });
});

describe('nlComplianceNotices', () => {
  const KOR = 'Vrijgesteld van OB o.g.v. artikel 25 Wet OB (kleineondernemersregeling)';

  it('prints the exemption by the date of the invoice', () => {
    expect(nlComplianceNotices(entity, invoice())).toEqual([KOR]);
    expect(nlComplianceNotices(entity, invoice({ issueDate: '2026-10-01' }))).toEqual([]);
    expect(nlComplianceNotices({ ...entity, jurisdictionCode: 'BE' }, invoice())).toEqual([]);
  });

  it('leaves it off a credit note that still has VAT', () => {
    expect(nlComplianceNotices(entity, invoice({ taxTotal: '21.00' }))).toEqual([]);
  });

  it('looks at the own VAT only when the invoice has the VAT of another EU country', () => {
    const german = { taxCategoryCode: 'oss', taxAmount: 19 };
    // Nothing on it is exempt: all of it is taxed in Germany.
    expect(nlComplianceNotices(entity, invoice({ taxTotal: '19.00', taxBreakdown: [german] }))).toEqual([]);
    const exempt = { taxRate: 0, taxAmount: 0 };
    expect(nlComplianceNotices(entity, invoice({ taxTotal: '19.00', taxBreakdown: [german, exempt] }))).toEqual([KOR]);
  });

  it('prints the reverse charge', () => {
    const rows = (taxCategoryCode: string) => ({ taxBreakdown: [{ taxCategoryCode }] });
    const nl = { jurisdictionCode: 'NL' };
    expect(nlComplianceNotices(nl, invoice(rows('eu_b2b_service')))[0]).toContain('art. 196');
    expect(nlComplianceNotices(nl, invoice(rows('eu_b2b_goods')))[0]).toContain('art. 138');
    expect(nlComplianceNotices(nl, invoice(rows('reverse_charge')))).toEqual(['BTW verlegd']);
  });
});
