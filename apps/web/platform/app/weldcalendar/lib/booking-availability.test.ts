import { describe, expect, it } from 'vitest';
import { bookableRangesForDay } from './booking-availability';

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

  it('accounts for the buffers around a slot', () => {
    const buffered = { ...page, bufferBefore: 10, bufferAfter: 10 };
    // Slots start at 09:10, 10:30, 11:50, ...; 11:50 is the first after 11:20.
    expect(bookableRangesForDay(buffered, day(25), NOW)).toEqual([{ start: '11:40', end: '17:00' }]);
  });
});
