import { addDays, addMinutes, differenceInMinutes, format, startOfDay } from 'date-fns';
import type { BookingPage, TimeRange, WeeklyAvailability } from '@/hooks/queries/use-calendar-queries';

/** The API's defaults when a booking page stores no notice or advance window. */
const DEFAULT_MIN_NOTICE_MINUTES = 60;
const DEFAULT_MAX_ADVANCE_DAYS = 60;

type AvailabilitySource = Pick<
  BookingPage,
  'availability' | 'dateOverrides' | 'minNotice' | 'maxAdvance' | 'duration'
>;

/** `WeeklyAvailability`'s keys by `Date.getDay()`. They are data, so never in the UI language. */
const WEEKDAY_KEYS: ReadonlyArray<keyof WeeklyAvailability> = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];

/** The `WeeklyAvailability` key of `day`'s weekday. */
export function weekdayKey(day: Date): keyof WeeklyAvailability {
  return WEEKDAY_KEYS[day.getDay()] ?? 'sunday';
}

const toMinutes = (clock: string): number => {
  const [h = 0, m = 0] = clock.split(':').map(Number);
  return h * 60 + m;
};

const toClock = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/**
 * The hours a booking page offers on `day`, before any notice or past-time
 * rule: an adjusted date replaces the weekly hours for that date (empty =
 * unavailable).
 */
export function offeredRangesForDay(page: AvailabilitySource, day: Date): TimeRange[] {
  const override = page.dateOverrides?.find((o) => o.date === format(day, 'yyyy-MM-dd'));
  if (override) return override.slots;
  return page.availability?.[weekdayKey(day)] ?? [];
}

/**
 * The hours a guest could still book on `day`: nothing in the past, nothing
 * inside the page's minimum notice or beyond its advance window, and the
 * adjusted hours of the date. A range that starts too early moves to the first
 * slot that is allowed, keeping the slot grid the page lays out from its start.
 *
 * The grid is the backend's (`rust/modules/calendar/src/slots.rs`): slots
 * follow each other every `duration` minutes from the start of a range, and a
 * slot is too soon when it starts less than the minimum notice from now.
 * Buffers only keep a slot clear of other events, so they don't move the grid.
 *
 * The clock is the browser's; the page's own timezone is not applied.
 */
export function bookableRangesForDay(page: AvailabilitySource, day: Date, now: Date = new Date()): TimeRange[] {
  const dayStart = startOfDay(day);
  const maxAdvance = page.maxAdvance ?? DEFAULT_MAX_ADVANCE_DAYS;
  if (dayStart > addDays(startOfDay(now), maxAdvance)) return [];

  const minNotice = page.minNotice ?? DEFAULT_MIN_NOTICE_MINUTES;
  const earliest = differenceInMinutes(addMinutes(now, minNotice), dayStart);
  if (earliest >= 24 * 60) return [];

  const step = page.duration || 60;

  return offeredRangesForDay(page, day).flatMap((range) => {
    const start = toMinutes(range.start);
    const end = toMinutes(range.end);
    if (earliest <= start) return [range];
    const skipped = Math.ceil((earliest - start) / step);
    const movedStart = start + skipped * step;
    return movedStart + step <= end ? [{ start: toClock(movedStart), end: range.end }] : [];
  });
}
