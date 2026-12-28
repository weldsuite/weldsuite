import { getLocale } from '@weldsuite/i18n';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { parseLocaleNumber } from '@/lib/i18n/parse-number';

const DAY_MINUTES = 24 * 60;

/** The time fields of the Log time dialog, as typed. */
export interface EntryTimes {
  hours: string;
  minutes: string;
  startTime: string;
  endTime: string;
  /** The entry being edited runs past midnight, so an earlier end is on the next day. */
  overnight: boolean;
}

/**
 * Minutes between two "HH:mm" clock times, or null when either is missing or
 * the range is not positive. An end before the start is rejected rather than
 * wrapped past midnight, except for an entry that already ran overnight.
 */
export function minutesFromRange({ startTime, endTime, overnight }: Pick<EntryTimes, 'startTime' | 'endTime' | 'overnight'>): number | null {
  if (!startTime || !endTime) return null;
  const [sh, sm] = startTime.split(':').map(Number);
  const [eh, em] = endTime.split(':').map(Number);
  if ([sh, sm, eh, em].some((n) => !Number.isFinite(n))) return null;
  const minutes = eh * 60 + em - (sh * 60 + sm);
  if (minutes > 0) return minutes;
  return overnight && minutes < 0 ? minutes + DAY_MINUTES : null;
}

/** "HH:mm" on the given date, or `daysLater`, as an ISO string. Undefined when unset. */
export function combineDateAndTime(date: Date, time: string, daysLater = 0): string | undefined {
  if (!time) return undefined;
  const [h, m] = time.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return undefined;
  const combined = new Date(date);
  combined.setDate(combined.getDate() + daysLater);
  combined.setHours(h, m, 0, 0);
  return combined.toISOString();
}

/** Whether the end is on the day after the start: "02:20" for an entry from 23:00. */
export function endsNextDay({ startTime, endTime, overnight }: Pick<EntryTimes, 'startTime' | 'endTime' | 'overnight'>): boolean {
  return overnight && !!startTime && !!endTime && endTime < startTime;
}

/** Whether a stored entry ends on a later day than it started. */
export function runsOvernight(start?: string | Date | null, end?: string | Date | null): boolean {
  if (!start || !end) return false;
  const from = new Date(start);
  const to = new Date(end);
  return to > from && to.toDateString() !== from.toDateString();
}

/** A typed amount in the person's own notation (`1,5` or `1.5`); empty is 0, anything unusable null. */
function readAmount(text: string): number | null {
  if (!text.trim()) return 0;
  const value = parseLocaleNumber(text, getIntlLocale(getLocale()));
  return value !== null && value >= 0 ? value : null;
}

/**
 * Entry length in minutes: the clock range wins, else the hours and minutes
 * fields. 0 when a field can't be read, so a typo is never saved as less time.
 */
export function resolveEntryMinutes(times: EntryTimes): number {
  const range = minutesFromRange(times);
  if (range !== null) return range;
  const hours = readAmount(times.hours);
  const minutes = readAmount(times.minutes);
  return hours === null || minutes === null ? 0 : Math.round(hours * 60 + minutes);
}
