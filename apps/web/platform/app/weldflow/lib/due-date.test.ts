import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { dueDateBounds, isOverdue, localDay } from './due-date';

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

  it('is overdue from the day after the due date, unless the task is closed', () => {
    const now = new Date('2026-12-28T10:00:00');
    const due = new Date('2026-12-27T00:00:00');
    expect(isOverdue({ dueDate: due, status: 'todo' }, now)).toBe(true);
    expect(isOverdue({ dueDate: new Date('2026-12-28T00:00:00'), status: 'todo' }, now)).toBe(false);
    expect(isOverdue({ status: 'todo' }, now)).toBe(false);
    for (const status of ['done', 'cancelled']) expect(isOverdue({ dueDate: due, status }, now)).toBe(false);
  });

  it('stays on midnight when the clocks change', () => {
    const { startOfTomorrow } = dueDateBounds(new Date('2026-03-29T00:30:00'));
    expect([startOfTomorrow.getDate(), startOfTomorrow.getHours()]).toEqual([30, 0]);
  });
});
