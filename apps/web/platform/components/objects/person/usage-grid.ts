/**
 * The squares of the Product usage tab: a day per square, weekdays as rows
 * (Monday first) and the last 26 weeks as columns, the current one last.
 */

const DAY_MS = 86_400_000;
const WEEKS = 26;
/** Weeks at the end whose month name would run out of the chart. */
const NO_TICK_WEEKS = 2;

export interface UsageGrid {
  /** Weekday names, Monday first. */
  rows: string[];
  /** Each week's Monday ("29 Jun"). */
  columns: string[];
  /** `values[weekday][week]`; null outside `from`–`to`. */
  values: (number | null)[][];
  /** The first week of each month. */
  columnTicks: number[];
  /** The value drawn at full strength: a rare peak doesn't fade every other day. */
  max: number;
  /** A square's day, written out. */
  dayTitle: (row: string, column: string) => string;
}

interface UsageDays {
  from: string;
  to: string;
  days: readonly { day: string; events: number }[];
}

/** The 90th percentile of the active days. */
function fullStrength(counts: number[]): number {
  const sorted = [...counts].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.9) - 1] ?? 0;
}

export function usageGrid({ from, to, days }: UsageDays, language: string): UsageGrid {
  // Calendar days, computed in UTC so no clock change moves them.
  const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
  const first = ms(from);
  const last = ms(to);
  const lastMonday = last - ((new Date(last).getUTCDay() + 6) % 7) * DAY_MS;
  const start = lastMonday - (WEEKS - 1) * 7 * DAY_MS;
  const at = (weekday: number, week: number) => start + (week * 7 + weekday) * DAY_MS;

  const text = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(language, { ...options, timeZone: 'UTC' });
  const weekdayName = text({ weekday: 'short' });
  const mondayName = text({ day: 'numeric', month: 'short' });
  const fullDay = text({ dateStyle: 'full' });

  const counts = new Map(days.map((entry) => [ms(entry.day), entry.events]));
  const weekdays = [0, 1, 2, 3, 4, 5, 6];
  const weeks = Array.from({ length: WEEKS }, (_, week) => week);
  const rows = weekdays.map((weekday) => weekdayName.format(at(weekday, 0)));
  const columns = weeks.map((week) => mondayName.format(at(0, week)));
  const month = (week: number) => new Date(at(0, week)).getUTCMonth();

  return {
    rows,
    columns,
    values: weekdays.map((weekday) =>
      weeks.map((week) => {
        const day = at(weekday, week);
        return day < first || day > last ? null : (counts.get(day) ?? 0);
      }),
    ),
    columnTicks: weeks.filter((week) => week > 0 && week < WEEKS - NO_TICK_WEEKS && month(week) !== month(week - 1)),
    max: fullStrength(days.map((entry) => entry.events)),
    dayTitle: (row, column) => fullDay.format(at(rows.indexOf(row), columns.indexOf(column))),
  };
}
