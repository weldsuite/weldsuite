import { describe, it, expect } from 'vitest';
import {
  DEFAULT_WELD_TAX_CODE,
  WELD_TAX_CODES,
  WELD_TAX_CODE_INFO,
  isAvalaraTaxCode,
  isWeldTaxCode,
  normalizeWeldTaxCode,
  toAvalaraTaxCode,
} from './tax-codes';
import { SalesTaxEngineError } from '../../sales-tax/types';

describe('WeldBooks tax codes', () => {
  it('lists the twelve product codes with a label and description each', () => {
    expect(WELD_TAX_CODES).toHaveLength(12);
    for (const code of WELD_TAX_CODES) {
      const info = WELD_TAX_CODE_INFO[code];
      expect(info.code).toBe(code);
      expect(info.label.length).toBeGreaterThan(0);
      expect(info.description.length).toBeGreaterThan(10);
    }
  });

  it('recognises WeldBooks codes only', () => {
    expect(isWeldTaxCode('saas')).toBe(true);
    expect(isWeldTaxCode('txcd_99999999')).toBe(false);
    expect(isWeldTaxCode('P0000000')).toBe(false);
    expect(isWeldTaxCode('')).toBe(false);
    expect(isWeldTaxCode(undefined)).toBe(false);
  });

  it('falls back to general for a stored value it does not know', () => {
    expect(normalizeWeldTaxCode('clothing')).toBe('clothing');
    expect(normalizeWeldTaxCode('standard')).toBe(DEFAULT_WELD_TAX_CODE);
    expect(normalizeWeldTaxCode(null)).toBe('general');
    expect(normalizeWeldTaxCode(undefined)).toBe('general');
  });
});

describe('Avalara tax codes', () => {
  it('maps every WeldBooks code to an Avalara code, for both uses', () => {
    for (const code of WELD_TAX_CODES) {
      for (const use of ['business', 'personal'] as const) {
        const mapped = toAvalaraTaxCode(code, use);
        expect(isAvalaraTaxCode(mapped), `${code} ${use} -> ${mapped}`).toBe(true);
      }
    }
  });

  it('uses the Avalara codes', () => {
    expect(toAvalaraTaxCode('general')).toBe('P0000000');
    expect(toAvalaraTaxCode('non_taxable')).toBe('NT');
    expect(toAvalaraTaxCode('digital_goods')).toBe('D0000000');
    expect(toAvalaraTaxCode('shipping')).toBe('FR020100');
    expect(toAvalaraTaxCode('services')).toBe('S0000000');
    expect(toAvalaraTaxCode('professional_services')).toBe('SP140000');
    expect(toAvalaraTaxCode('prescription_drugs')).toBe('PH050102');
  });

  it('splits clothing and SaaS by use', () => {
    expect(toAvalaraTaxCode('clothing', 'personal')).toBe('PC040100');
    expect(toAvalaraTaxCode('clothing', 'business')).toBe('PC030100');
    expect(toAvalaraTaxCode('saas', 'personal')).toBe('SW054000');
    expect(toAvalaraTaxCode('saas', 'business')).toBe('SW054002');
  });

  it('passes an Avalara code through, treats blank as general, and refuses to guess anything else', () => {
    expect(toAvalaraTaxCode('PC040158')).toBe('PC040158');
    expect(toAvalaraTaxCode('NT')).toBe('NT');
    expect(toAvalaraTaxCode('')).toBe('P0000000');
    expect(() => toAvalaraTaxCode('grocery')).toThrow(SalesTaxEngineError);
    expect(() => toAvalaraTaxCode('txcd_99999999')).toThrow(/No Avalara tax code is mapped/);
    expect(() => toAvalaraTaxCode('ABC')).toThrow(SalesTaxEngineError);
  });

  it('keeps Avalara codes apart from WeldBooks codes', () => {
    expect(isAvalaraTaxCode('general')).toBe(false);
    expect(isAvalaraTaxCode('NT')).toBe(true);
    expect(isAvalaraTaxCode('PA0010000')).toBe(true);
  });

  it('is deterministic: the same inputs give the same code', () => {
    for (const code of WELD_TAX_CODES) {
      expect(toAvalaraTaxCode(code, 'business')).toBe(toAvalaraTaxCode(code, 'business'));
      expect(toAvalaraTaxCode(code, 'personal')).toBe(toAvalaraTaxCode(code, 'personal'));
    }
  });
});
