import { describe, expect, it } from 'vitest';
import { periodLabel } from './format';
import { EMAIL_LOCALES, HAND_KEPT_EMAIL_LOCALES, emailStrings, intlLocale } from './i18n';

describe('periodLabel', () => {
  it('writes an ISO week as "Week 45, 2026" in both languages', () => {
    expect(periodLabel('en', '2026-W45')).toBe('Week 45, 2026');
    expect(periodLabel('nl', '2026-W45')).toBe('Week 45, 2026');
    expect(periodLabel('en', '2026-W05')).toBe('Week 5, 2026');
    expect(periodLabel('en', '2026-W53')).toBe('Week 53, 2026');
  });

  it('writes a month in the language of the reader', () => {
    expect(periodLabel('en', '2026-11')).toBe('November 2026');
    expect(periodLabel('nl', '2026-11')).toBe('november 2026');
    expect(periodLabel('en', '2026-01')).toBe('January 2026');
    expect(periodLabel('nl', '2026-03')).toBe('maart 2026');
    expect(periodLabel('nl', '2026-12')).toBe('december 2026');
    expect(periodLabel('cs', '2026-05')).toBe('květen 2026');
    expect(periodLabel('pl', '2026-04')).toBe('kwiecień 2026');
    expect(periodLabel('la', '2026-05')).toBe('Maius 2026');
  });

  // The memory keys a text by its English, and the full month "May" is also the short one: the memory
  // languages take the form a month has before a year from Intl (`pnpm i18n:translate write`).
  it('names every month of a memory language the way Intl writes it before a year', () => {
    for (const locale of EMAIL_LOCALES) {
      if (HAND_KEPT_EMAIL_LOCALES.includes(locale) || locale === 'la') continue;
      const format = new Intl.DateTimeFormat(intlLocale(locale), { month: 'long', year: 'numeric', timeZone: 'UTC' });
      const expected = Array.from(
        { length: 12 },
        (_, month) => format.formatToParts(new Date(Date.UTC(2026, month, 15))).find((part) => part.type === 'month')?.value,
      );
      expect(emailStrings(locale).dates.months, locale).toEqual(expected);
    }
  });

  it('returns anything else as it is', () => {
    for (const other of ['2026-W00', '2026-W54', '2026-13', '2026-00', '2026', 'Q4', '', ' 2026-W45']) {
      expect(periodLabel('en', other)).toBe(other);
    }
  });
});
