import { format } from 'date-fns';
import { useUserPreferences } from '@/hooks/queries/use-settings-queries';
import { getLocale } from '@weldsuite/i18n';
import { usesTwelveHourClock } from '@/lib/i18n/date-locale';

/**
 * First day of the week on every WeldCalendar surface: the main grid, the
 * sidebar mini-calendar, date pickers, the booking editor and the booking
 * portal. Monday, like the rest of the platform.
 */
export const WEEK_STARTS_ON = 1 as const;

/** The user's clock preference (`/user-preferences` `timeFormat`). */
export type TimeFormat = '12h' | '24h';

export function toTimeFormat(value: string | null | undefined): TimeFormat {
  return value === '24h' ? '24h' : '12h';
}

/**
 * The clock of the signed-in user. `12h` is what the server answers for
 * someone who never chose, so a language that writes 24 hours (Dutch) keeps
 * them.
 */
export function useTimeFormat(): TimeFormat {
  const { data } = useUserPreferences();
  return usesTwelveHourClock(getLocale()) ? toTimeFormat(data?.timeFormat) : '24h';
}

/** "6:00 PM" (12h) or "18:00" (24h). */
export function formatClock(date: Date, timeFormat: TimeFormat): string {
  return format(date, timeFormat === '24h' ? 'HH:mm' : 'h:mm a');
}

/**
 * Short form for tight spots such as month-view chips: "6 PM" / "6:30 PM" in
 * 12h, "18:00" in 24h.
 */
export function formatClockCompact(date: Date, timeFormat: TimeFormat): string {
  if (timeFormat === '24h') return format(date, 'HH:mm');
  return format(date, date.getMinutes() === 0 ? 'h a' : 'h:mm a');
}

/** "8:00 AM – 9:00 AM" / "08:00 – 09:00". */
export function formatClockRange(start: Date, end: Date, timeFormat: TimeFormat): string {
  return `${formatClock(start, timeFormat)} – ${formatClock(end, timeFormat)}`;
}

/**
 * The range for a narrow block on the time grid: AM/PM is written once when
 * both ends share it ("10:30 – 11:30 AM"), so the end time still fits.
 */
export function formatClockRangeShort(start: Date, end: Date, timeFormat: TimeFormat): string {
  if (timeFormat === '24h' || format(start, 'a') !== format(end, 'a')) return formatClockRange(start, end, timeFormat);
  return `${format(start, 'h:mm')} – ${formatClock(end, timeFormat)}`;
}
