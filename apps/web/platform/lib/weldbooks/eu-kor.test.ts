import { describe, expect, it } from 'vitest';
import type { EuKorStatement } from '@/lib/api/domains/weldbooks-sales';
import { euKorExempt, euKorStatementText, usesEuKor } from './eu-kor';

const entity = {
  jurisdictionCode: 'NL',
  jurisdictionSettings: { euKor: { startDate: '2026-04-01', endDate: '2026-10-01', countries: [{ country: 'DE' }] } },
};

describe('euKorExempt', () => {
  it('goes by the country and the date of the invoice', () => {
    expect(euKorExempt(entity, 'DE', '2026-03-31')).toBe(false);
    expect(euKorExempt(entity, 'DE', '2026-04-01')).toBe(true);
    expect(euKorExempt(entity, 'DE', '2026-10-01')).toBe(false);
    expect(euKorExempt(entity, 'FR', '2026-05-01')).toBe(false);
    expect(euKorExempt(entity, undefined, '2026-05-01')).toBe(false);
    expect(euKorExempt({ ...entity, jurisdictionCode: 'BE' }, 'DE', '2026-05-01')).toBe(false);
  });
});

describe('usesEuKor', () => {
  it('needs a start date', () => {
    expect(usesEuKor(entity)).toBe(true);
    expect(usesEuKor({ jurisdictionCode: 'NL', jurisdictionSettings: {} })).toBe(false);
    expect(usesEuKor(null)).toBe(false);
  });
});

describe('euKorStatementText', () => {
  it('is a table of plain values', () => {
    const data = { lines: [{ country: 'NL', turnover: 100 }, { country: 'DE', turnover: 2.5 }] } as EuKorStatement;
    expect(euKorStatementText(data, ['Country', 'Turnover'])).toBe('Country\tTurnover\nNL\t100.00\nDE\t2.50');
  });
});
