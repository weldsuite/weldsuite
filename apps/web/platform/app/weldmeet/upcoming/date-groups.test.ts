import { describe, expect, it } from 'vitest';
import { isInUpcomingDateGroup, UPCOMING_DATE_GROUPS } from './date-groups';

const groupsOf = (d: Date, now: Date) => UPCOMING_DATE_GROUPS.filter((group) => isInUpcomingDateGroup(group, d, now));

describe('upcoming date groups', () => {
  it('puts a January meeting seen in December in "next month" only, not in next year too', () => {
    const now = new Date(2026, 11, 17, 9, 0);
    expect(groupsOf(new Date(2027, 0, 14, 10, 0), now)).toEqual(['next-month']);
  });

  it('puts a Sunday meeting seen on Saturday in "tomorrow" only, not in next week too', () => {
    const saturday = new Date(2026, 11, 19, 9, 0);
    expect(groupsOf(new Date(2026, 11, 20, 10, 0), saturday)).toEqual(['tomorrow']);
  });

  it('puts the first days of next month in one group when next week runs into it', () => {
    const now = new Date(2026, 11, 28, 9, 0); // Monday 28 December
    expect(groupsOf(new Date(2027, 0, 2, 10, 0), now)).toHaveLength(1);
    expect(groupsOf(new Date(2027, 0, 8, 10, 0), now)).toHaveLength(1);
  });

  it('gives every day of the next two years exactly one group', () => {
    const now = new Date(2026, 5, 13, 9, 0);
    for (let day = 0; day < 560; day++) {
      const d = new Date(2026, 5, 13 + day, 12, 0);
      expect(groupsOf(d, now), d.toDateString()).toHaveLength(1);
    }
  });
});
