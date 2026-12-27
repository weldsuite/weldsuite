import { describe, expect, it } from 'vitest';
import type { OssRateOption, OssReturn } from '@/lib/api/domains/weldbooks-sales';
import { matchingOssRate, ossLevelWith, ossReturnText, quarterOf } from './oss';

const rate = (id: string, category: OssRateOption['category'], supply: OssRateOption['supply']): OssRateOption => ({
  id, category, supply, country: 'DK', rate: '25', name: 'VAT 25% DK',
});

describe('matchingOssRate', () => {
  const danish = [rate('oss:DK:standard:goods', 'standard', 'goods'), rate('oss:DK:standard:services', 'standard', 'services')];

  it('takes the same kind of sale in the other country, else its usual rate', () => {
    expect(matchingOssRate('oss:DE:standard:services', danish)).toBe('oss:DK:standard:services');
    // Denmark has no reduced rate.
    expect(matchingOssRate('oss:DE:reduced:services', danish)).toBe('oss:DK:standard:services');
    expect(matchingOssRate('oss:DE:standard:goods', [])).toBeNull();
  });
});

describe('ossLevelWith', () => {
  const at = (turnover: number, previousTurnover = 0) => ({ turnover, previousTurnover, limit: 10000 });

  it('counts the invoice being written, and last year', () => {
    expect(ossLevelWith(at(7000), 500)).toBe('ok');
    expect(ossLevelWith(at(7000), 1000)).toBe('near');
    expect(ossLevelWith(at(9500), 500)).toBe('near');
    expect(ossLevelWith(at(9500), 501)).toBe('over');
    expect(ossLevelWith(at(0, 10001), 0)).toBe('over');
    // Books in another currency: the euro threshold says nothing.
    expect(ossLevelWith({ turnover: 0, previousTurnover: 0, limit: null }, 50000)).toBe('ok');
  });
});

describe('quarterOf', () => {
  it('counts back over the year', () => {
    expect(quarterOf('2026-12-27')).toEqual({ year: 2026, quarter: 4 });
    expect(quarterOf('2027-01-01', 1)).toEqual({ year: 2026, quarter: 4 });
    expect(quarterOf('2026-03-31', 4)).toEqual({ year: 2025, quarter: 1 });
  });
});

describe('ossReturnText', () => {
  it('is a table of plain values, the corrections below it', () => {
    const data = {
      lines: [{ country: 'DE', supply: 'goods', rate: 19, taxable: 100, tax: 19 }],
      corrections: [{ year: 2026, quarter: 2, country: 'FR', taxable: -50, tax: -10 }],
    } as OssReturn;
    const text = ossReturnText(data, {
      columns: ['Country', 'Type', 'Rate', 'Turnover', 'VAT'],
      supply: { goods: 'goods', services: 'services' },
      corrections: 'Changes',
      correctionColumns: ['Quarter', 'Country', 'Turnover', 'VAT'],
    });
    expect(text.split('\n')).toEqual([
      'Country\tType\tRate\tTurnover\tVAT',
      'DE\tgoods\t19\t100.00\t19.00',
      '',
      'Changes',
      'Quarter\tCountry\tTurnover\tVAT',
      '2026-Q2\tFR\t-50.00\t-10.00',
    ]);
  });
});
