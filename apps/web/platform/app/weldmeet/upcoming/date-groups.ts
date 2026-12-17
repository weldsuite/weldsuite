import { addDays, addMonths, addYears, isBefore, isSameDay, startOfDay, startOfMonth, startOfYear } from 'date-fns';

export const UPCOMING_DATE_GROUPS = [
  'today',
  'tomorrow',
  'this-week',
  'next-week',
  'this-month',
  'next-month',
  'this-year',
  'next-year',
] as const;

export type UpcomingDateGroup = (typeof UPCOMING_DATE_GROUPS)[number];

/**
 * The one date group a meeting on `d` falls in, seen from `now`, or null when
 * it is further off than next year. Each group starts where the one before it
 * ended, so they never overlap: in December "next month" is also next year,
 * on a Saturday tomorrow is already next week, and late in a month next week
 * runs into next month. A date before today stays in "this week", as before.
 */
export function upcomingDateGroup(d: Date, now: Date): UpcomingDateGroup | null {
  if (isSameDay(d, now)) return 'today';
  if (isSameDay(d, addDays(now, 1))) return 'tomorrow';
  const endOfThisWeek = startOfDay(addDays(now, 7 - now.getDay()));
  const ends: [UpcomingDateGroup, Date][] = [
    ['this-week', endOfThisWeek],
    ['next-week', addDays(endOfThisWeek, 7)],
    ['this-month', startOfMonth(addMonths(now, 1))],
    ['next-month', startOfMonth(addMonths(now, 2))],
    ['this-year', startOfYear(addYears(now, 1))],
    ['next-year', startOfYear(addYears(now, 2))],
  ];
  for (const [group, end] of ends) {
    if (isBefore(d, end)) return group;
  }
  return null;
}

/** Whether a meeting on `d` belongs in date group `group`, seen from `now`. */
export function isInUpcomingDateGroup(group: UpcomingDateGroup, d: Date, now: Date): boolean {
  return upcomingDateGroup(d, now) === group;
}
