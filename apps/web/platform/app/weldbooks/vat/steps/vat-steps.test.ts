import { describe, expect, it } from 'vitest';
import type { VatReturn } from '@/lib/api/domains/weldbooks';
import { countryVatRows, previousReturn, returnToFile, stepKey, vatRows, vatSteps } from './vat-steps';

const make = (over: Partial<VatReturn>) =>
  ({ id: 'v4', status: 'calculated', periodType: 'quarterly', periodStart: '2026-10-01', periodEnd: '2026-12-31', rubrieken: {}, ...over }) as VatReturn;

describe('vatSteps', () => {
  it('leads from what is due, past what is open and EU sales, to filing', () => {
    const vr = make({ rubrieken: { r3b: 500, r5g: 10 } });
    const checks = {
      missing_receipts: { count: 2, sampleIds: [] },
      possible_duplicates: { count: 0, sampleIds: [] },
      open_transfers: { count: 1, sampleIds: [], restricted: true },
    } as never;
    expect(vatSteps(vr, checks).map(stepKey)).toEqual(['total', 'missing_receipts', 'euSales', 'file']);
  });

  it('has nothing to decide once the return is filed', () => {
    expect(vatSteps(make({ status: 'filed' }), undefined).map(stepKey)).toEqual(['done']);
  });
});

describe('vatRows', () => {
  it('leaves out empty boxes but always shows the sum', () => {
    const rows = vatRows({ rubrieken: { r1a: '100.00', r1aBtw: '21.00', r5a: '21.00', r5g: '21.00' } } as never);
    expect(rows.slice(-3).map((row) => row.key)).toEqual(['r5a', 'r5b', 'r5g']);
    expect(rows.at(-1)).toMatchObject({ vat: 21, total: true });
  });
});

it('compares with the last return of the same length and leads through the oldest open one', () => {
  const q2 = make({ id: 'v2', periodStart: '2026-04-01', status: 'filed' });
  const q3 = make({ id: 'v3', periodStart: '2026-07-01' });
  const year = make({ id: 'y', periodStart: '2026-09-01', periodType: 'annual', status: 'filed' });
  const q4 = make({});
  expect(previousReturn(q4, [q2, q3, year, q4])?.id).toBe('v3');
  expect(previousReturn(q2, [q2, q3, q4])).toBeNull();
  expect(returnToFile([q4, q3, q2])?.id).toBe('v3');
});

describe('countryVatRows', () => {
  it('lists the filled Belgian boxes under turnover or VAT, then the totals', () => {
    const vr = make({ rubrieken: { b03: 1000, b54: 210, b71: 210, b01: 0, r5a: 210, r5b: 0, r5g: 210 } });
    expect(countryVatRows(vr, 'BE')).toEqual([
      { key: 'b03', turnover: 1000, vat: null, total: false },
      { key: 'b54', turnover: null, vat: 210, total: false },
      { key: 'r5a', turnover: null, vat: 210, total: false },
      { key: 'r5b', turnover: null, vat: 0, total: false },
      { key: 'r5g', turnover: null, vat: 210, total: true },
    ]);
  });
});
