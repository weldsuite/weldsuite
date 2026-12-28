import { afterEach, describe, expect, it } from 'vitest';
import type { AnalyticsValue } from '@weldsuite/app-api-client/schemas/analytics';
import { setWorkspaceFormat } from '@/lib/weldbooks/workspace-format';
import {
  currencyFractionDigits,
  formatAxisTick,
  formatBucketStart,
  formatDuration,
  formatKpiValue,
  formatMoney,
  formatNumeric,
  formatRatio,
  formatValue,
  isEmptyValue,
  minorToMajor,
  numericValue,
  primaryCurrency,
} from './analytics-format';
import { dimensionLabel, metricLabel } from './analytics-labels';

describe('money from minor units', () => {
  it('knows the fraction digits of a currency', () => {
    expect(currencyFractionDigits('EUR')).toBe(2);
    expect(currencyFractionDigits('JPY')).toBe(0);
    expect(currencyFractionDigits('KWD')).toBe(3);
    expect(currencyFractionDigits('nope')).toBe(2);
  });

  it('formats cents of EUR with two decimals', () => {
    expect(formatMoney('en-US', { currency: 'EUR', minor: 1234567 })).toBe('€12,345.67');
    expect(formatMoney('nl-NL', { currency: 'EUR', minor: 1234567 })).toMatch(/12\.345,67/);
  });

  it('keeps a 0-decimal currency whole: 1234 minor units of JPY are 1234 yen', () => {
    expect(minorToMajor(1234, 'JPY')).toBe(1234);
    expect(formatMoney('en-US', { currency: 'JPY', minor: 1234 })).toBe('¥1,234');
  });

  it('keeps three decimals for KWD: 1234 fils are 1.234 dinar', () => {
    expect(minorToMajor(1234, 'KWD')).toBe(1.234);
    expect(formatMoney('en-US', { currency: 'KWD', minor: 1234 })).toMatch(/1\.234$/);
  });

  it('falls back to the code for a currency Intl does not know', () => {
    expect(formatMoney('en-US', { currency: 'XXXX', minor: 500 })).toBe('5 XXXX');
  });
});

describe('ratio and duration', () => {
  it('writes a ratio as a percentage with one decimal at most', () => {
    expect(formatRatio('en-US', 0.2456)).toBe('24.6%');
    expect(formatRatio('en-US', 1)).toBe('100%');
    expect(formatRatio('en-US', null)).toBe('\u2014');
  });

  it('writes a duration with its two largest units', () => {
    expect(formatDuration('en-US', 45)).toBe('45s');
    expect(formatDuration('en-US', 330)).toBe('5m 30s');
    expect(formatDuration('en-US', 2 * 86_400 + 4 * 3_600 + 59)).toBe('2d 4h');
    expect(formatDuration('en-US', 3_600)).toBe('1h');
    expect(formatDuration('en-US', 0)).toBe('0s');
    expect(formatDuration('en-US', null)).toBe('\u2014');
  });
});

describe('values by kind', () => {
  it('lists every currency, the largest first, and splits a KPI into value and hint', () => {
    const value: AnalyticsValue = {
      kind: 'money',
      totals: [
        { currency: 'EUR', minor: 482000 },
        { currency: 'USD', minor: 60000 },
      ],
    };
    expect(formatValue('en-US', value)).toBe('€4,820.00 \u00b7 $600.00');
    expect(formatKpiValue('en-US', value)).toEqual({ primary: '€4,820.00', secondary: '$600.00' });
    expect(formatKpiValue('en-US', { kind: 'money', totals: [] })).toEqual({ primary: '0' });
    expect(formatKpiValue('en-US', { kind: 'count', value: 1284 })).toEqual({ primary: '1,284' });
  });

  it('draws money in the largest currency and counts the rest as zero', () => {
    const first: AnalyticsValue = { kind: 'money', totals: [{ currency: 'EUR', minor: 1000 }, { currency: 'USD', minor: 99 }] };
    const second: AnalyticsValue = { kind: 'money', totals: [{ currency: 'USD', minor: 50 }] };
    const currency = primaryCurrency([first, second]);
    expect(currency).toBe('EUR');
    expect(numericValue(first, currency)).toBe(10);
    expect(numericValue(second, currency)).toBe(0);
    expect(formatNumeric('en-US', 'money', 10, currency)).toBe('€10.00');
  });

  it('knows an empty value from a zero ratio', () => {
    expect(isEmptyValue({ kind: 'count', value: 0 })).toBe(true);
    expect(isEmptyValue({ kind: 'money', totals: [] })).toBe(true);
    expect(isEmptyValue({ kind: 'ratio', numerator: 0, denominator: 0, value: null })).toBe(true);
    expect(isEmptyValue({ kind: 'ratio', numerator: 0, denominator: 5, value: 0 })).toBe(false);
    expect(isEmptyValue({ kind: 'duration', medianSeconds: null, averageSeconds: null, count: 0 })).toBe(true);
  });
});

describe('bucket labels', () => {
  it('labels a bucket by its size', () => {
    expect(formatBucketStart('en-US', 'day', '2026-03-09')).toBe('Mar 9');
    expect(formatBucketStart('en-US', 'month', '2026-03-01')).toBe('Mar 2026');
    expect(formatBucketStart('en-US', 'quarter', '2026-04-01')).toBe('Q2 2026');
    expect(formatBucketStart('en-US', 'year', '2026-01-01')).toBe('2026');
    expect(formatBucketStart('en-US', 'hour', '2026-03-09T14:00')).toMatch(/Mar 9.*2:00 PM/);
  });
});

describe('metric labels', () => {
  it('reads a nested key, a flat key, and falls back to the id', () => {
    expect(metricLabel({ crm: { wonValue: 'Won value' } }, 'crm.wonValue', 'crm.won_value')).toBe('Won value');
    expect(metricLabel({ 'crm.wonValue': 'Won value' }, 'crm.wonValue', 'crm.won_value')).toBe('Won value');
    expect(metricLabel({}, 'crm.wonValue', 'crm.won_value')).toBe('crm.won_value');
    expect(metricLabel({ crm: 'oops' }, 'crm.wonValue', 'crm.won_value')).toBe('crm.won_value');
  });

  it('names a dimension or shows its key', () => {
    expect(dimensionLabel({ owner: 'owner' }, 'owner')).toBe('owner');
    expect(dimensionLabel({ owner: 'owner' }, 'pipeline')).toBe('pipeline');
  });
});

describe('amounts in the number format of the workspace', () => {
  afterEach(() => setWorkspaceFormat({}));

  it('follow it, while counts follow the language', () => {
    setWorkspaceFormat({ moneyLocale: 'nl-NL' });
    expect(formatMoney('en-US', { currency: 'EUR', minor: 1234567 })).toMatch(/12\.345,67/);
    expect(formatAxisTick('en-US', 'money', 1.5, 'EUR')).toMatch(/1,5/);
    expect(formatValue('en-US', { kind: 'count', value: 1234 })).toBe('1,234');
  });
});
