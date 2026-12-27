import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { calendarDayInputValue, parseCalendarDay, toCalendarDay } from './calendar-day';

afterEach(() => vi.unstubAllEnvs());

describe.each(['Europe/Amsterdam', 'UTC', 'America/New_York'])('a calendar day in %s', (zone) => {
  beforeEach(() => {
    vi.stubEnv('TZ', zone);
  });

  it('stores the day that was picked', () => {
    expect(toCalendarDay(new Date(2026, 11, 20))).toBe('2026-12-20');
  });

  it.each(['2026-12-20', '2026-12-20T00:00:00Z', '2026-12-20T00:00:00.000Z', '2026-12-20T00:00:00+00:00'])(
    'reads %s as the 20th',
    (stored) => {
      const day = parseCalendarDay(stored);
      expect([day?.getFullYear(), day?.getMonth(), day?.getDate()]).toEqual([2026, 11, 20]);
      expect(calendarDayInputValue(stored)).toBe('2026-12-20');
    },
  );
});

describe('parseCalendarDay', () => {
  it('reads what the table used to store (local midnight as a moment) as the day that was picked', () => {
    vi.stubEnv('TZ', 'Europe/Amsterdam');
    expect(calendarDayInputValue('2026-12-19T23:00:00.000Z')).toBe('2026-12-20');
  });

  it('has no day for an empty or unreadable value', () => {
    expect(parseCalendarDay(null)).toBeUndefined();
    expect(parseCalendarDay('')).toBeUndefined();
    expect(parseCalendarDay('soon')).toBeUndefined();
    expect(calendarDayInputValue(undefined)).toBe('');
  });
});
