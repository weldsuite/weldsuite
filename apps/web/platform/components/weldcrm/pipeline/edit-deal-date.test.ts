import { describe, expect, it } from 'vitest';
import { formatDealDate, parseDealDate } from './edit-deal-date';

describe('edit-deal-date', () => {
  it('round-trips a Dutch long date', () => {
    const date = new Date(2026, 11, 4);
    const text = formatDealDate(date, 'nl');
    expect(text).toBe('04 december 2026');
    const parsed = parseDealDate(text, 'nl');
    expect(parsed && [parsed.getFullYear(), parsed.getMonth(), parsed.getDate()]).toEqual([2026, 11, 4]);
  });

  it('parses a Dutch date typed without a leading zero', () => {
    const parsed = parseDealDate('4 december 2026', 'nl');
    expect(parsed?.getDate()).toBe(4);
    expect(parsed?.getMonth()).toBe(11);
  });

  it('round-trips English and still accepts ISO', () => {
    const text = formatDealDate(new Date(2026, 11, 4), 'en');
    expect(parseDealDate(text, 'en')?.getDate()).toBe(4);
    expect(parseDealDate('2026-12-04', 'en')?.getFullYear()).toBe(2026);
  });

  it('returns undefined for junk', () => {
    expect(parseDealDate('not a date', 'nl')).toBeUndefined();
  });
});
