import { describe, expect, it } from 'vitest';
import { bareTld, formatMoney, importSummary, markupLabel } from './format';

describe('formatMoney', () => {
  it('formats an amount in major units as money', () => {
    expect(formatMoney('12.5', 'EUR')).toBe('€12.50');
    expect(formatMoney('1234', 'EUR')).toBe('€1,234.00');
  });

  it('leaves what is not a number as it is', () => {
    expect(formatMoney('n/a', 'EUR')).toBe('n/a');
  });

  it('falls back to the amount and the code for a currency Intl rejects', () => {
    expect(formatMoney('10.00', 'EURO')).toBe('10.00 EURO');
  });
});

describe('markupLabel', () => {
  it('shows a fixed margin in the row currency, a percentage, or a dash', () => {
    expect(markupLabel({ markupAmount: 250, markupPercent: null, currency: 'EUR' })).toBe('+€2.50');
    expect(markupLabel({ markupAmount: null, markupPercent: '12.50', currency: 'EUR' })).toBe('+12.5%');
    expect(markupLabel({ markupAmount: null, markupPercent: null, currency: 'EUR' })).toBe('—');
  });
});

describe('bareTld', () => {
  it('drops one leading dot', () => {
    expect(bareTld('.com')).toBe('com');
    expect(bareTld('co.uk')).toBe('co.uk');
  });
});

describe('importSummary', () => {
  const copy = { backfillSuccess: '{updated} updated, {inserted} new of {fetched}', backfillAlreadyComplete: '{fetched} match' };

  it('counts what changed', () => {
    expect(importSummary({ inserted: 2, updated: 1, fetched: 40 }, copy)).toBe('1 updated, 2 new of 40');
    expect(importSummary({ inserted: 0, updated: 5, fetched: 40 }, copy)).toBe('5 updated, 0 new of 40');
  });

  it('says so when nothing changed', () => {
    expect(importSummary({ inserted: 0, updated: 0, fetched: 40 }, copy)).toBe('40 match');
  });
});
