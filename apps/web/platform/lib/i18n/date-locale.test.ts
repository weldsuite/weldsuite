import { afterEach, describe, expect, it, vi } from 'vitest';

const language = vi.hoisted(() => ({ current: 'en' }));
vi.mock('@weldsuite/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@weldsuite/i18n')>()),
  getLocale: () => language.current,
}));

import { languages } from '@weldsuite/i18n/locales';
import {
  formatDayRangeNow,
  formatDistanceToNowLocalized,
  formatLocalized,
  formatMediumDate,
  formatMonthYear,
  formatShortDate,
  getDateFnsLocale,
  getIntlLocale,
  loadDateFnsLocale,
  usesTwelveHourClock,
} from './date-locale';

const date = new Date(2026, 9, 12, 12, 0, 0);

describe('date-locale', () => {
  it('formats in the selected language', () => {
    expect(formatShortDate(date, 'en')).toBe('Oct 12');
    expect(formatShortDate(date, 'nl')).toMatch(/12 okt/);
    expect(formatMediumDate(date, 'en')).toBe('Oct 12, 2026');
    expect(formatMediumDate(date, 'nl')).toMatch(/12 okt\.? 2026/);
    expect(formatMonthYear(date, 'nl')).toMatch(/okt/);
  });

  it('returns an empty string for missing or invalid dates', () => {
    expect(formatShortDate(null, 'en')).toBe('');
    expect(formatMediumDate('not a date', 'nl')).toBe('');
  });

  it('maps languages to locales', () => {
    expect(getIntlLocale('nl')).toBe('nl-NL');
    expect(getDateFnsLocale('nl').code).toBe('nl');
    expect(getDateFnsLocale('en').code).toBe('en-US');
  });

  it('loads the date-fns locale of every language, English standing in until it has', async () => {
    expect(getDateFnsLocale('sv').code).toBe('en-US');
    await Promise.all(languages.map((language) => loadDateFnsLocale(language)));
    for (const language of languages) {
      const locale = getDateFnsLocale(language);
      expect(locale.code, language).toBeTruthy();
      expect(locale.localize?.month(9, { width: 'wide' }), language).toBeTruthy();
    }
    expect(getDateFnsLocale('sv').code).toBe('sv');
    expect(getDateFnsLocale('no').code).toBe('nb');
    expect(getDateFnsLocale('cnr').code).toBe('sr-Latn');
    // Latin has no date data of its own: Italian names stand in.
    expect(getDateFnsLocale('la').code).toBe('it');
    // Loading again is a no-op.
    await expect(loadDateFnsLocale('sv')).resolves.toBeUndefined();
  });

  it('writes the names of Irish and Romansh from Intl, where date-fns has no locale', async () => {
    await Promise.all([loadDateFnsLocale('ga'), loadDateFnsLocale('rm')]);
    const irish = getDateFnsLocale('ga');
    expect(irish.code).toBe('ga');
    expect(irish.localize?.month(9, { width: 'wide' })).toBe(
      new Intl.DateTimeFormat('ga-IE', { month: 'long' }).format(new Date(2000, 9, 1)),
    );
    expect(irish.localize?.month(0)).toBeTruthy();
    expect(irish.localize?.day(0, { width: 'narrow' })).toBeTruthy();
    expect(irish.localize?.day(1, { width: 'abbreviated' })).toBeTruthy();
    const distance = irish.formatDistance;
    expect(distance('xMinutes', 5)).toBeTruthy();
    expect(distance('halfAMinute', 1)).toBeTruthy();
    expect(distance('aboutXHours', 2, { addSuffix: true, comparison: 1 })).toBeTruthy();
    expect(distance('xDays', 3, { addSuffix: true, comparison: -1 })).toBeTruthy();
    expect(distance('lessThanXSeconds', 3)).toBeTruthy();
    expect(getDateFnsLocale('rm').code).toBe('rm');
  });

  it('formats with the current UI language outside a component', () => {
    expect(formatLocalized(date, 'yyyy-MM-dd')).toBe('2026-10-12');
    expect(formatDistanceToNowLocalized(new Date(Date.now() - 3 * 24 * 60 * 60 * 1000), { addSuffix: true })).toMatch(/3/);
  });
});

describe('dates in words', () => {
  const evening = new Date(2026, 11, 28, 22, 5);

  afterEach(() => {
    language.current = 'en';
  });

  it('keeps the English order in English', () => {
    expect(formatLocalized(evening, 'EEE, MMM d')).toBe('Mon, Dec 28');
    expect(formatLocalized(evening, 'MMM d, yyyy, h:mm a')).toBe('Dec 28, 2026, 10:05 PM');
    expect(formatDayRangeNow(new Date(2026, 11, 21), new Date(2026, 11, 27))).toMatch(/^Dec 21\s–\s27, 2026$/);
  });

  it('writes day, month and clock the Dutch way in Dutch', () => {
    language.current = 'nl';
    expect(formatLocalized(evening, 'EEE, MMM d')).toBe('ma 28 dec');
    expect(formatLocalized(evening, 'EEEE, MMMM d')).toBe('maandag 28 december');
    expect(formatLocalized(evening, 'MMMM d, yyyy')).toBe('28 december 2026');
    expect(formatLocalized(evening, 'MMM d, HH:mm')).toBe('28 dec, 22:05');
    expect(formatLocalized(evening, 'MMM d, yyyy, h:mm a')).toBe('28 dec 2026, 22:05');
    expect(formatLocalized(evening, 'yyyy-MM-dd')).toBe('2026-12-28');
    expect(formatDayRangeNow(new Date(2026, 11, 21), new Date(2026, 11, 27))).toBe('21–27 dec 2026');
  });

  it('knows which languages use a 12-hour clock', () => {
    expect(usesTwelveHourClock('en')).toBe(true);
    expect(usesTwelveHourClock('nl')).toBe(false);
  });
});
