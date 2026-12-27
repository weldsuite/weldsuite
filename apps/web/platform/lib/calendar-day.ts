/**
 * A date without a time, such as a founding date or a custom date field. It is
 * the same day for everyone, so it is stored as `YYYY-MM-DD` and never goes
 * through `toISOString()`: midnight in Amsterdam is still the day before in UTC.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The stored day as local midnight, for calendars and date formatters. A plain
 * day and midnight UTC (how the API returns a day) give that day in every time
 * zone; any other moment gives its day here.
 */
export function parseCalendarDay(value: unknown): Date | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const moment = new Date(value as string | number | Date);
  if (Number.isNaN(moment.getTime())) return undefined;
  // `YYYY-MM-DD` is read as midnight UTC too.
  if (typeof value === 'string' && moment.getTime() % DAY_MS === 0) {
    return new Date(moment.getUTCFullYear(), moment.getUTCMonth(), moment.getUTCDate());
  }
  return new Date(moment.getFullYear(), moment.getMonth(), moment.getDate());
}

/** The day picked in a calendar, as it is stored: `YYYY-MM-DD`. */
export function toCalendarDay(date: Date): string {
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** A stored day for a native date input: `YYYY-MM-DD`, or empty when there is none. */
export function calendarDayInputValue(value: unknown): string {
  const day = parseCalendarDay(value);
  return day ? toCalendarDay(day) : '';
}
