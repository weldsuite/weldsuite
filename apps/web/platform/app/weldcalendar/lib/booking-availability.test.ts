import { afterEach, describe, expect, it, vi } from 'vitest';
import { bookableRangesForDay, offeredRangesForDay, weekdayKey } from './booking-availability';

// The UI language, which must not change which weekly hours a date gets.
const ui = vi.hoisted(() => ({ language: 'en' }));
vi.mock('@weldsuite/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@weldsuite/i18n')>()),
  getLocale: () => ui.language,
}));

const WEEKDAY = [{ start: '09:00', end: '17:00' }];
const page = {
  duration: 60,
  minNotice: 0,
  maxAdvance: 60,
  availability: {
    monday: WEEKDAY, tuesday: WEEKDAY, wednesday: WEEKDAY, thursday: WEEKDAY, friday: WEEKDAY, saturday: [], sunday: [],
  },
};

// Wednesday 2026-11-25, 11:20 local.
const NOW = new Date(2026, 10, 25, 11, 20);
const day = (d: number) => new Date(2026, 10, d);

describe('bookableRangesForDay', () => {
  it('offers nothing on days before today', () => {
    expect(bookableRangesForDay(page, day(23), NOW)).toEqual([]);
    expect(bookableRangesForDay(page, day(24), NOW)).toEqual([]);
  });

  it('keeps the whole day for tomorrow and later', () => {
    expect(bookableRangesForDay(page, day(26), NOW)).toEqual(WEEKDAY);
  });

  it('drops the slots that already started today, keeping the slot grid', () => {
    expect(bookableRangesForDay(page, day(25), NOW)).toEqual([{ start: '12:00', end: '17:00' }]);
  });

  it('honours the minimum notice', () => {
    expect(bookableRangesForDay({ ...page, minNotice: 120 }, day(25), NOW)).toEqual([{ start: '14:00', end: '17:00' }]);
    expect(bookableRangesForDay({ ...page, minNotice: 24 * 60 }, day(26), NOW)).toEqual([{ start: '12:00', end: '17:00' }]);
  });

  it('offers nothing once today has no slot left', () => {
    expect(bookableRangesForDay(page, day(25), new Date(2026, 10, 25, 16, 30))).toEqual([]);
  });

  it('uses the adjusted hours of a date instead of the weekly ones', () => {
    const adjusted = { ...page, dateOverrides: [{ date: '2026-11-26', slots: [{ start: '10:00', end: '12:00' }] }, { date: '2026-11-27', slots: [] }] };
    expect(bookableRangesForDay(adjusted, day(26), NOW)).toEqual([{ start: '10:00', end: '12:00' }]);
    expect(bookableRangesForDay(adjusted, day(27), NOW)).toEqual([]);
  });

  it('stops after the advance window', () => {
    expect(bookableRangesForDay({ ...page, maxAdvance: 1 }, day(26), NOW)).toEqual(WEEKDAY);
    expect(bookableRangesForDay({ ...page, maxAdvance: 1 }, day(27), NOW)).toEqual([]);
  });

  it('keeps the backend grid: buffers do not move the slots', () => {
    // Half-hour slots from 10:00 (the backend steps by the duration alone),
    // with 15 minutes of buffer on either side.
    const buffered = {
      ...page,
      duration: 30,
      bufferBefore: 15,
      bufferAfter: 15,
      availability: { ...page.availability, wednesday: [{ start: '10:00', end: '17:00' }] },
    };
    const at = (h: number, m: number) => new Date(2026, 10, 25, h, m);
    expect(bookableRangesForDay(buffered, day(25), at(9, 50))).toEqual([{ start: '10:00', end: '17:00' }]);
    expect(bookableRangesForDay(buffered, day(25), at(10, 10))).toEqual([{ start: '10:30', end: '17:00' }]);
    expect(bookableRangesForDay(buffered, day(25), at(10, 20))).toEqual([{ start: '10:30', end: '17:00' }]);
    expect(bookableRangesForDay(buffered, day(25), at(10, 30))).toEqual([{ start: '10:30', end: '17:00' }]);
  });
});

describe('weekly hours in another UI language', () => {
  afterEach(() => {
    ui.language = 'en';
  });

  it.each(['nl', 'fr', 'es', 'pt'])('finds the weekly hours of a date in %s', (language) => {
    ui.language = language;
    expect(weekdayKey(day(25))).toBe('wednesday');
    expect(weekdayKey(day(29))).toBe('sunday');
    expect(offeredRangesForDay(page, day(26))).toEqual(WEEKDAY);
    expect(bookableRangesForDay(page, day(26), NOW)).toEqual(WEEKDAY);
  });
});
