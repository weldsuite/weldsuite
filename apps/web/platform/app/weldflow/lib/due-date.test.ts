import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { dueDateBounds, localDay } from './due-date';

beforeAll(() => { vi.stubEnv('TZ', 'Europe/Amsterdam'); });
afterAll(() => { vi.unstubAllEnvs(); });

const days = (now: string) => {
  const { startOfToday, startOfTomorrow, startOfNextWeek } = dueDateBounds(new Date(now));
  return [startOfToday, startOfTomorrow, startOfNextWeek].map(localDay);
};

describe('localDay', () => {
  it('is the day here, not the UTC day', () => {
    expect(localDay(new Date('2026-12-21T23:00:00Z'))).toBe('2026-12-22');
  });
});

describe('dueDateBounds', () => {
  it('ends this week at the next Monday, as the server filter does', () => {
    expect(days('2026-12-15T12:00:00')).toEqual(['2026-12-15', '2026-12-16', '2026-12-21']);
    expect(days('2026-03-07T12:00:00')).toEqual(['2026-03-07', '2026-03-08', '2026-03-09']);
  });

  it('reaches the Monday after next on a Sunday', () => {
    expect(days('2026-03-08T12:00:00')).toEqual(['2026-03-08', '2026-03-09', '2026-03-16']);
  });

  it('stays on midnight when the clocks change', () => {
    const { startOfTomorrow } = dueDateBounds(new Date('2026-03-29T00:30:00'));
    expect([startOfTomorrow.getDate(), startOfTomorrow.getHours()]).toEqual([30, 0]);
  });
});
