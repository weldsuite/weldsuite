/**
 * The period the Results tab shows. The forms API takes two moments, so the
 * periods of the shared range picker are worked out here, in the member's own
 * days. A form is read from its first answer on, so all time is the default.
 */

import { parseAnalyticsCustomRange } from '@weldsuite/ui/components/analytics-range-picker';

export const ALL_TIME = 'all_time' as const;
export const RESULT_PERIODS = ['last_7_days', 'last_30_days', 'last_90_days', 'last_365_days', 'this_month', 'last_month'] as const;
type ResultPeriod = (typeof RESULT_PERIODS)[number];

export interface PeriodQuery {
  from?: string;
  to?: string;
}

/** The fewest days a chart over time covers, so a new form's has a line and not a dot. */
const FEWEST_DAYS = 7;

const isPeriod = (value: unknown): value is ResultPeriod => (RESULT_PERIODS as readonly unknown[]).includes(value);
const day = (date: string, time: string) => new Date(`${date}T${time}`);

/** A period from the address; all time when it is not one we know. */
export function parsePeriod(value: unknown): string {
  if (isPeriod(value)) return value;
  const custom = typeof value === 'string' ? parseAnalyticsCustomRange(value) : null;
  if (!custom || Number.isNaN(day(custom.from, '00:00').getTime()) || Number.isNaN(day(custom.to, '00:00').getTime())) return ALL_TIME;
  return `${custom.from}..${custom.to}`;
}

/** The first moment of the day `days` before `now`. */
function daysBefore(now: Date, days: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
}

/** The period as the API's `from` and `to`; what is open on a side is left out. */
export function periodQuery(period: string, now = new Date()): PeriodQuery {
  const custom = parseAnalyticsCustomRange(period);
  if (custom) return { from: day(custom.from, '00:00').toISOString(), to: day(custom.to, '23:59:59.999').toISOString() };
  switch (period) {
    case 'last_7_days':
      return { from: daysBefore(now, 6).toISOString() };
    case 'last_30_days':
      return { from: daysBefore(now, 29).toISOString() };
    case 'last_90_days':
      return { from: daysBefore(now, 89).toISOString() };
    case 'last_365_days':
      return { from: daysBefore(now, 364).toISOString() };
    case 'this_month':
      return { from: new Date(now.getFullYear(), now.getMonth(), 1).toISOString() };
    case 'last_month':
      return {
        from: new Date(now.getFullYear(), now.getMonth() - 1, 1).toISOString(),
        to: new Date(new Date(now.getFullYear(), now.getMonth(), 1).getTime() - 1).toISOString(),
      };
    default:
      return {};
  }
}

/** The same for the insights, which cover the last 30 days when no start is given: from the day the form was made. */
export function insightsQuery(period: PeriodQuery, createdAt: string, now = new Date()): PeriodQuery {
  if (period.from) return period;
  const created = new Date(createdAt);
  const week = daysBefore(now, FEWEST_DAYS - 1);
  const from = created < week ? new Date(created.getFullYear(), created.getMonth(), created.getDate()) : week;
  return { ...period, from: from.toISOString() };
}

interface DayCounts {
  date: string;
  views: number;
  starts: number;
  completions: number;
}

/** More days than this are drawn as weeks. */
const MOST_DAYS = 92;

/** The counts per day, or per seven days when there are too many days to tell apart. */
export function activityPoints(days: readonly DayCounts[]): DayCounts[] {
  if (days.length <= MOST_DAYS) return [...days];
  const weeks: DayCounts[] = [];
  // From the last day back, so the newest point is a full week.
  for (let end = days.length; end > 0; end -= 7) {
    const week = days.slice(Math.max(0, end - 7), end);
    weeks.unshift({
      date: week[0]!.date,
      views: week.reduce((sum, { views }) => sum + views, 0),
      starts: week.reduce((sum, { starts }) => sum + starts, 0),
      completions: week.reduce((sum, { completions }) => sum + completions, 0),
    });
  }
  return weeks;
}
