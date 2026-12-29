import { addDays, addMonths, addYears, isBefore, isSameDay, startOfMonth, startOfWeek, startOfYear } from 'date-fns';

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
 * runs into next month. Weeks start on Monday, as in WeldCalendar. A date before today stays in "this week", as before.
 */
export function upcomingDateGroup(d: Date, now: Date): UpcomingDateGroup | null {
  if (isSameDay(d, now)) return 'today';
  if (isSameDay(d, addDays(now, 1))) return 'tomorrow';
  const endOfThisWeek = startOfWeek(addDays(now, 7), { weekStartsOn: 1 });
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

/** Whether a meeting on `d` belongs in date group `group`, seen from `now`; one with no date is in none. */
export function isInUpcomingDateGroup(group: UpcomingDateGroup, d: Date | null, now: Date): boolean {
  return !!d && upcomingDateGroup(d, now) === group;
}

/** The groups after this month, which the date filter offers as one choice, "later". */
const LATER: ReadonlySet<UpcomingDateGroup | null> = new Set<UpcomingDateGroup | null>(['next-month', 'this-year', 'next-year', null]);

/**
 * Whether a meeting on `d` matches the date filter's choice `value`: one of the
 * date groups up to this month, or "later" for everything after it.
 */
export function matchesUpcomingDateFilter(d: Date, value: string, now: Date): boolean {
  const group = upcomingDateGroup(d, now);
  return value === 'later' ? LATER.has(group) : group === value;
}
