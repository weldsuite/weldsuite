import { describe, expect, it } from 'vitest';
import {
  customerPriceMajor,
  markupKindOf,
  markupValueOf,
  parseMarkupInput,
  parsePriceMajor,
  parseTldInput,
} from './domain-pricing-markup';

describe('parsePriceMajor', () => {
  it('normalizes a valid amount to two decimals', () => {
    expect(parsePriceMajor('15.5')).toEqual({ ok: true, value: '15.50' });
    expect(parsePriceMajor(' 9 ')).toEqual({ ok: true, value: '9.00' });
  });

  it('accepts comma decimals', () => {
    expect(parsePriceMajor('11,00')).toEqual({ ok: true, value: '11.00' });
  });

  it('rejects empty, negative and not-quite-numbers', () => {
    for (const raw of ['', '-1', '12abc', '1e3', '1.234', '.5']) {
      expect(parsePriceMajor(raw)).toEqual({ ok: false, code: 'invalid' });
    }
  });

  it('rejects values above numeric(10, 2)', () => {
    expect(parsePriceMajor('99999999.99')).toEqual({ ok: true, value: '99999999.99' });
    expect(parsePriceMajor('100000000')).toEqual({ ok: false, code: 'out_of_range' });
  });
});

describe('parseMarkupInput', () => {
  it('reads a percentage or a fixed amount in cents', () => {
    expect(parseMarkupInput('percent', '20')).toEqual({ ok: true, data: { markupAmount: null, markupPercent: '20.00' } });
    expect(parseMarkupInput('amount', '2,50')).toEqual({ ok: true, data: { markupAmount: 250, markupPercent: null } });
    expect(parseMarkupInput('none', 'anything')).toEqual({ ok: true, data: { markupAmount: null, markupPercent: null } });
  });

  it('keeps a percentage within numeric(5, 2)', () => {
    expect(parseMarkupInput('percent', '999.99').ok).toBe(true);
    expect(parseMarkupInput('percent', '1000')).toEqual({ ok: false, code: 'out_of_range' });
  });

  it('refuses what is not a margin', () => {
    expect(parseMarkupInput('percent', '-5')).toEqual({ ok: false, code: 'invalid' });
    expect(parseMarkupInput('double', '5')).toEqual({ ok: false, code: 'invalid' });
  });
});

describe('parseTldInput', () => {
  it('strips a leading dot and lowercases', () => {
    expect(parseTldInput('.COM')).toEqual({ ok: true, tld: 'com' });
  });

  it('accepts multi-label TLDs', () => {
    expect(parseTldInput('co.uk')).toEqual({ ok: true, tld: 'co.uk' });
  });

  it('rejects empty and invalid labels', () => {
    expect(parseTldInput('')).toEqual({ ok: false, code: 'invalid' });
    expect(parseTldInput('com.')).toEqual({ ok: false, code: 'invalid' });
  });
});

describe('customerPriceMajor', () => {
  it('adds percent markup onto an authored renewal', () => {
    expect(customerPriceMajor('11.00', { markupAmount: null, markupPercent: '20' })).toBe('13.20');
  });

  it('prefers a fixed amount', () => {
    expect(customerPriceMajor('8.99', { markupAmount: 200, markupPercent: '50' })).toBe('10.99');
  });
});

describe('customerPriceMajor without a price', () => {
  it('has nothing to add a margin to', () => {
    expect(customerPriceMajor('', { markupAmount: 200, markupPercent: null })).toBeNull();
  });

  it('ignores a percentage it cannot read', () => {
    expect(customerPriceMajor('10', { markupAmount: null, markupPercent: 'x' })).toBe('10.00');
  });
});

describe('markupKindOf and markupValueOf', () => {
  it("open a row's margin as it was set", () => {
    const amount = { markupAmount: 250, markupPercent: null };
    expect([markupKindOf(amount), markupValueOf(amount)]).toEqual(['amount', '2.50']);
    const percent = { markupAmount: null, markupPercent: '12.50' };
    expect([markupKindOf(percent), markupValueOf(percent)]).toEqual(['percent', '12.5']);
    const none = { markupAmount: null, markupPercent: null };
    expect([markupKindOf(none), markupValueOf(none)]).toEqual(['none', '']);
  });
});
