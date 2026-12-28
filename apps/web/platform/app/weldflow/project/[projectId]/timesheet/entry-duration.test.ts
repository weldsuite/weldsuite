import { beforeEach, describe, expect, it, vi } from 'vitest';
import { combineDateAndTime, endsNextDay, minutesFromRange, resolveEntryMinutes, runsOvernight } from './entry-duration';

const language = vi.hoisted(() => ({ current: 'en' }));
vi.mock('@weldsuite/i18n', () => ({ getLocale: () => language.current }));

const typed = (hours: string, minutes = '') => ({ hours, minutes, startTime: '', endTime: '', overnight: false });

describe('resolveEntryMinutes', () => {
  beforeEach(() => {
    language.current = 'en';
  });

  it.each([['1.5', 90], ['1,5', 90], ['.25', 15], ['2', 120], ['', 0]])('reads %s hours as %i minutes', (hours, minutes) => {
    expect(resolveEntryMinutes(typed(hours))).toBe(minutes);
  });

  it('reads a Dutch decimal comma', () => {
    language.current = 'nl';
    expect(resolveEntryMinutes(typed('1,5'))).toBe(90);
    expect(resolveEntryMinutes(typed('1,5', '10'))).toBe(100);
  });

  it('gives no duration rather than a shorter one for text it cannot read', () => {
    expect(resolveEntryMinutes(typed('1u', '30'))).toBe(0);
    expect(resolveEntryMinutes(typed('-1'))).toBe(0);
  });
});

describe('a range past midnight', () => {
  const night = { startTime: '23:00', endTime: '02:20' };

  it('counts only for an entry that already ran overnight', () => {
    expect(minutesFromRange({ ...night, overnight: false })).toBeNull();
    expect(minutesFromRange({ ...night, overnight: true })).toBe(200);
    expect(minutesFromRange({ startTime: '22:00', endTime: '23:00', overnight: true })).toBe(60);
  });

  it('puts the end on the next day', () => {
    expect(endsNextDay({ ...night, overnight: true })).toBe(true);
    expect(endsNextDay({ startTime: '22:00', endTime: '23:00', overnight: true })).toBe(false);
    const start = new Date(2026, 4, 31);
    expect(combineDateAndTime(start, '02:20', 1)).toBe(new Date(2026, 5, 1, 2, 20).toISOString());
  });

  it('recognises a stored entry that ends on a later day', () => {
    expect(runsOvernight(new Date(2026, 4, 1, 23), new Date(2026, 4, 2, 2, 20))).toBe(true);
    expect(runsOvernight(new Date(2026, 4, 1, 9), new Date(2026, 4, 1, 10))).toBe(false);
    expect(runsOvernight(new Date(2026, 4, 1, 9), null)).toBe(false);
  });
});
