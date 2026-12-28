/** Dashboard period selector values, and how they map onto the trends endpoint. */
export type DashboardPeriod = 'today' | 'weekly' | 'monthly' | 'yearly';
export type TrendApiPeriod = 'day' | 'week' | 'month' | 'year';

export function mapPeriodToApi(period: string): TrendApiPeriod {
  switch (period) {
    case 'today': return 'day';
    case 'monthly': return 'month';
    case 'yearly': return 'year';
    case 'weekly':
    default: return 'week';
  }
}

/**
 * Trend buckets arrive as `YYYY-MM-DD` (or `YYYY-MM-01` for the yearly view).
 * `new Date('2026-10-01')` is UTC midnight, which reads as the previous day west
 * of Greenwich, so date-only values are built in local time.
 */
export function parseTrendDate(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return new Date(value);
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/** Axis tick: month names for the yearly view, `Oct 6` otherwise. */
export function formatTrendTick(value: string, period: TrendApiPeriod, locale: string): string {
  const date = parseTrendDate(value);
  if (Number.isNaN(date.getTime())) return value;
  return period === 'year'
    ? date.toLocaleDateString(locale, { month: 'short' })
    : date.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}

/** Tooltip heading: `October 2026` for a monthly bucket, `Oct 6, 2026` otherwise. */
export function formatTrendLabel(value: string, period: TrendApiPeriod, locale: string): string {
  const date = parseTrendDate(value);
  if (Number.isNaN(date.getTime())) return value;
  return period === 'year'
    ? date.toLocaleDateString(locale, { month: 'long', year: 'numeric' })
    : date.toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric' });
}

/** One bucket of the trends endpoint: runs started that day (or month), and how many succeeded or failed. */
export interface ExecutionTrendDataPoint {
  date: string;
  total: number;
  success: number;
  failure: number;
}

/**
 * How many dates each trends period shows. The server looks back 24 hours, 7
 * days, 30 days or a year from now, so 24 hours touch two dates, and the
 * others also return the tail of the date (or month) before the first one.
 */
const PERIOD_BUCKETS: Record<TrendApiPeriod, number> = { day: 2, week: 7, month: 30, year: 12 };

const pad = (n: number) => String(n).padStart(2, '0');
/** The server dates its buckets in UTC, so the window is counted in UTC too. */
const utcKey = (year: number, month: number, day: number) => {
  const date = new Date(Date.UTC(year, month, day));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
};

/**
 * The trends as a continuous series over the whole period: the endpoint only
 * returns buckets that had a run, so every day (or, for the yearly view, every
 * month) without one is filled in as zero. The line then spans the period and
 * a quiet week reads as a flat line rather than a single dot. What falls before
 * the first date is left out: it is only part of that day or month.
 */
export function trendSeries(
  trends: readonly ExecutionTrendDataPoint[],
  period: TrendApiPeriod,
  today: Date = new Date(),
): ExecutionTrendDataPoint[] {
  const keys = new Set<string>();
  const oldest = PERIOD_BUCKETS[period] - 1;
  const [year, month, day] = [today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()];
  for (let back = oldest; back >= 0; back--) {
    keys.add(period === 'year' ? utcKey(year, month - back, 1) : utcKey(year, month, day - back));
  }
  const [first = ''] = keys;
  // A bucket the server dated later than this device's clock still shows.
  const byDate = new Map(trends.filter((point) => point.date >= first).map((point) => [point.date, point]));
  for (const date of byDate.keys()) keys.add(date);
  return [...keys].sort((a, b) => a.localeCompare(b)).map((date) => byDate.get(date) ?? { date, total: 0, success: 0, failure: 0 });
}

/**
 * The label under each end of the overview's chart: `Dec 13` for a day, and
 * `Dec 2025` for a month, since the yearly view runs over two calendar years.
 */
export function formatTrendEdge(value: string, period: TrendApiPeriod, locale: string): string {
  if (period !== 'year') return formatTrendTick(value, period, locale);
  const date = parseTrendDate(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(locale, { month: 'short', year: 'numeric' });
}

/** The span a series covers, under the headline figure: `Dec 13 – Dec 20, 2026`, or `Jan 2026 – Dec 2026` for the yearly view. */
export function formatTrendSpan(first: string, last: string, period: TrendApiPeriod, locale: string): string {
  if (Number.isNaN(parseTrendDate(first).getTime()) || Number.isNaN(parseTrendDate(last).getTime())) return '';
  const end = period === 'year' ? formatTrendEdge(last, period, locale) : formatTrendLabel(last, period, locale);
  return `${formatTrendEdge(first, period, locale)} – ${end}`;
}

/**
 * A part of a whole as a percentage with one decimal. A few out of many never
 * read as none (`<0.1%`), nor all but a few as all (`99.9%`).
 */
export function formatShare(part: number, whole: number, locale: string): string {
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 });
  const share = whole > 0 ? part / whole : 0;
  if (share > 0 && share < 0.001) return `<${percent.format(0.001)}`;
  return percent.format(share < 1 ? Math.min(share, 0.999) : share);
}
