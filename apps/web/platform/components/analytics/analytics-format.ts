/**
 * How the analytics overview writes its numbers: counts, money (integer minor
 * units per currency), ratios and durations, and the points of a series, all
 * through `Intl` in the UI language. Pure functions, so the shell's tests can
 * pin them down.
 */

import type {
  AnalyticsBucket,
  AnalyticsMoney,
  AnalyticsValue,
} from '@weldsuite/app-api-client/schemas/analytics';
import { getWorkspaceFormat } from '@/lib/weldbooks/workspace-format';

/** Amounts follow the number format chosen in Settings, like every other amount; `locale` until that is known. */
function moneyLocale(locale: string): string {
  return getWorkspaceFormat().moneyLocale ?? locale;
}

/** What a number shows when there is nothing to show. */
export const NO_VALUE = '\u2014';

function numberFormat(locale: string, options?: Intl.NumberFormatOptions): Intl.NumberFormat {
  try {
    return new Intl.NumberFormat(locale, options);
  } catch {
    return new Intl.NumberFormat('en-US', options);
  }
}

/** How many decimals the currency's minor unit has: 2 for EUR, 0 for JPY, 3 for KWD. */
export function currencyFractionDigits(currency: string): number {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/** Minor units as a number of the currency's major unit (1234 cents of EUR is 12.34). */
export function minorToMajor(minor: number, currency: string): number {
  return minor / 10 ** currencyFractionDigits(currency);
}

export function formatCount(locale: string, value: number): string {
  return numberFormat(locale).format(value);
}

/** An amount in minor units, in its currency ("€12.34", "¥1,234", "KWD 1.234"). */
export function formatMoney(locale: string, money: AnalyticsMoney): string {
  const digits = currencyFractionDigits(money.currency);
  try {
    return new Intl.NumberFormat(moneyLocale(locale), {
      style: 'currency',
      currency: money.currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(minorToMajor(money.minor, money.currency));
  } catch {
    // Not a currency code Intl knows.
    return `${formatCount(moneyLocale(locale), minorToMajor(money.minor, money.currency))} ${money.currency}`;
  }
}

/** A 0-1 ratio as a percentage with at most one decimal; the dash when there is no denominator. */
export function formatRatio(locale: string, value: number | null): string {
  if (value === null) return NO_VALUE;
  return numberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(value);
}

const DURATION_UNITS = [
  { unit: 'day', seconds: 86_400 },
  { unit: 'hour', seconds: 3_600 },
  { unit: 'minute', seconds: 60 },
  { unit: 'second', seconds: 1 },
] as const;

/**
 * Seconds as the two largest units that are not zero ("2 d 4 h", "5 min 30 s",
 * "45 s"), in the narrow unit style of the locale; the dash when nothing was measured.
 */
export function formatDuration(locale: string, seconds: number | null): string {
  if (seconds === null) return NO_VALUE;
  let left = Math.max(0, Math.round(seconds));
  const parts: string[] = [];
  for (const { unit, seconds: size } of DURATION_UNITS) {
    const amount = Math.floor(left / size);
    left -= amount * size;
    if (amount > 0 && parts.length < 2) {
      parts.push(numberFormat(locale, { style: 'unit', unit, unitDisplay: 'narrow' }).format(amount));
    }
  }
  return parts.length > 0 ? parts.join(' ') : numberFormat(locale, { style: 'unit', unit: 'second', unitDisplay: 'narrow' }).format(0);
}

/** A value as text: money lists every currency (largest first), a duration is its median. */
export function formatValue(locale: string, value: AnalyticsValue): string {
  switch (value.kind) {
    case 'count':
      return formatCount(locale, value.value);
    case 'money':
      return value.totals.length === 0 ? formatCount(locale, 0) : value.totals.map((money) => formatMoney(locale, money)).join(' \u00b7 ');
    case 'ratio':
      return formatRatio(locale, value.value);
    case 'duration':
      return formatDuration(locale, value.medianSeconds);
  }
}

/** A KPI's big text and the smaller line under it: the largest currency is the value, the others go in the hint. */
export function formatKpiValue(locale: string, value: AnalyticsValue): { primary: string; secondary?: string } {
  if (value.kind === 'money' && value.totals.length > 1) {
    const [first, ...others] = value.totals;
    if (first) {
      return { primary: formatMoney(locale, first), secondary: others.map((money) => formatMoney(locale, money)).join(' \u00b7 ') };
    }
  }
  return { primary: formatValue(locale, value) };
}

/** The currency a chart of money values is drawn in: the one with the largest absolute total. */
export function primaryCurrency(values: readonly AnalyticsValue[]): string | null {
  const sums = new Map<string, number>();
  for (const value of values) {
    if (value.kind !== 'money') continue;
    for (const money of value.totals) {
      sums.set(money.currency, (sums.get(money.currency) ?? 0) + Math.abs(minorToMajor(money.minor, money.currency)));
    }
  }
  let best: string | null = null;
  let max = -1;
  for (const [currency, sum] of sums) {
    if (sum > max) {
      best = currency;
      max = sum;
    }
  }
  return best;
}

/**
 * A value as a number to draw: a count, money in `currency`'s major unit, a
 * ratio from 0 to 1, a duration's median in seconds. `null` when there is none.
 */
export function numericValue(value: AnalyticsValue, currency: string | null): number | null {
  switch (value.kind) {
    case 'count':
      return value.value;
    case 'money': {
      if (currency === null) return 0;
      const match = value.totals.find((money) => money.currency === currency);
      return match ? minorToMajor(match.minor, currency) : 0;
    }
    case 'ratio':
      return value.value;
    case 'duration':
      return value.medianSeconds;
  }
}

/** A drawn number as text, by the kind of the metric. */
export function formatNumeric(locale: string, kind: AnalyticsValue['kind'], value: number | null, currency: string | null): string {
  if (value === null) return NO_VALUE;
  switch (kind) {
    case 'count':
      return formatCount(locale, value);
    case 'money':
      return currency === null
        ? formatCount(locale, value)
        : formatMoney(locale, { currency, minor: Math.round(value * 10 ** currencyFractionDigits(currency)) });
    case 'ratio':
      return formatRatio(locale, value);
    case 'duration':
      return formatDuration(locale, value);
  }
}

/** A short tick or tooltip text of a number on a chart axis ("1.2K", "€1.2K", "45%"). */
export function formatAxisTick(locale: string, kind: AnalyticsValue['kind'], value: number, currency: string | null): string {
  switch (kind) {
    case 'ratio':
      return numberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(value);
    case 'duration':
      return formatDuration(locale, value);
    case 'money':
      if (currency !== null) {
        return numberFormat(moneyLocale(locale), { style: 'currency', currency, notation: 'compact', maximumFractionDigits: 1 }).format(value);
      }
      return numberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
    case 'count':
      return numberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
  }
}

/** True when nothing was counted: every number is zero or missing. */
export function isEmptyValue(value: AnalyticsValue): boolean {
  switch (value.kind) {
    case 'count':
      return value.value === 0;
    case 'money':
      return value.totals.every((money) => money.minor === 0);
    case 'ratio':
      return value.denominator === 0;
    case 'duration':
      return value.count === 0;
  }
}

function utcDate(start: string): Date {
  // `2026-03-09` or `2026-03-09T14:00`: wall-clock parts in the workspace zone, read as UTC so no zone shifts them.
  return new Date(start.length === 10 ? `${start}T00:00:00Z` : `${start}:00Z`);
}

/** The label of a bucket's first day or hour on a chart axis, by the bucket's size. */
export function formatBucketStart(locale: string, bucket: AnalyticsBucket, start: string): string {
  const date = utcDate(start);
  if (Number.isNaN(date.getTime())) return start;
  const options: Intl.DateTimeFormatOptions = { timeZone: 'UTC' };
  try {
    switch (bucket) {
      case 'hour':
        return new Intl.DateTimeFormat(locale, { ...options, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(date);
      case 'day':
      case 'week':
        return new Intl.DateTimeFormat(locale, { ...options, day: 'numeric', month: 'short' }).format(date);
      case 'month':
        return new Intl.DateTimeFormat(locale, { ...options, month: 'short', year: 'numeric' }).format(date);
      case 'quarter': {
        const quarter = Math.floor(date.getUTCMonth() / 3) + 1;
        return `Q${quarter} ${date.getUTCFullYear()}`;
      }
      case 'year':
        return String(date.getUTCFullYear());
    }
  } catch {
    return start;
  }
}

/** Two days as a range in the locale ("Dec 1 - 18, 2026"). */
export function formatDayRange(locale: string, from: string, to: string): string {
  const start = utcDate(from);
  const end = utcDate(to);
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).formatRange(start, end);
  } catch {
    return `${from} - ${to}`;
  }
}

/** One day in the locale ("Dec 1, 2026"). */
export function formatDay(locale: string, day: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(utcDate(day));
  } catch {
    return day;
  }
}

/**
 * Whether the page has to say which time zone its days are counted in: only
 * when that is not the reader's own. `UTC` is what a workspace that never
 * chose a zone has, and says nothing to most people.
 */
export function namesTimeZone(timeZone: string, own: string = Intl.DateTimeFormat().resolvedOptions().timeZone): boolean {
  return timeZone !== 'UTC' && timeZone !== own;
}
