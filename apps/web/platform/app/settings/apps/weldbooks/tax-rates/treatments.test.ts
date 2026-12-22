import { describe, expect, it } from 'vitest';
import type { TaxRate } from '@/lib/api/domains/weldbooks';
import { hasBuiltInPercentage, parsePercentage, treatmentsOf } from './treatments';

const rate = (over: Partial<TaxRate>): TaxRate => ({
  id: 'txr_1',
  name: 'BTW Hoog 21%',
  rate: '21.0000',
  type: 'both',
  jurisdictionCode: 'NL',
  taxCategoryCode: 'standard',
  jurisdictionMetadata: { btwRubriek: '1a' },
  isDefault: false,
  isActive: true,
  description: null,
  ledgerAccountId: null,
  ...over,
});

describe('treatmentsOf', () => {
  it('lists each category, use and return box once, with an active rate as the example', () => {
    const list = treatmentsOf([
      rate({ id: 'old', isActive: false }),
      rate({ id: 'new' }),
      rate({ id: 'input', type: 'purchase', jurisdictionMetadata: { btwRubriek: '5b' } }),
    ]);
    expect(list.map((r) => r.id)).toEqual(['new', 'input']);
  });
});

describe('hasBuiltInPercentage', () => {
  it('is true for Indian slabs and Brazilian profiles only', () => {
    expect(hasBuiltInPercentage(rate({ jurisdictionMetadata: { components: {} } }))).toBe(true);
    expect(hasBuiltInPercentage(rate({ jurisdictionMetadata: { br: {} } }))).toBe(true);
    expect(hasBuiltInPercentage(rate({}))).toBe(false);
  });
});

describe('parsePercentage', () => {
  it('takes 0 to 100 with up to four decimals, comma or point', () => {
    expect(parsePercentage('8,875')).toBe(8.875);
    expect(parsePercentage('0')).toBe(0);
    expect(parsePercentage('100')).toBe(100);
    expect(parsePercentage('100.5')).toBeNull();
    expect(parsePercentage('-1')).toBeNull();
    expect(parsePercentage('1.23456')).toBeNull();
    expect(parsePercentage('')).toBeNull();
  });
});
