/**
 * Pure helpers for a booking page's weekly availability, ported from the old
 * Next.js booking portal's client-side half. The server decides which slots
 * exist (rust/modules/calendar/src/slots.rs); the browser uses these only to
 * grey out the days that can never have one, so the picker does not offer a
 * day that is bound to be empty.
 *
 * Dates are `YYYY-MM-DD` strings: calendar dates in the booking page's own
 * time zone, which is also the zone its weekly hours are written in. No
 * helper here converts a zone (lib/zone.ts does).
 */

export interface AvailabilityRange {
  start: string
  end: string
}

export type WeeklyAvailabilityLike = Partial<Record<string, readonly AvailabilityRange[] | undefined>>

export const WEEKDAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const

export type WeekdayName = (typeof WEEKDAY_NAMES)[number]

/** Minutes since midnight for "HH:MM", or null when malformed. */
export function minutesOfDay(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value)
  if (!match) return null
  return Number(match[1]) * 60 + Number(match[2])
}

/** True when the range ends after it starts. */
export function isValidRange(range: AvailabilityRange): boolean {
  const start = minutesOfDay(range.start)
  const end = minutesOfDay(range.end)
  return start !== null && end !== null && end > start
}

/**
 * Drops ranges that can never produce a slot (end not after start). The
 * editor and the API reject them now, but pages saved earlier may still hold
 * them.
 */
export function sanitizeAvailability(availability: WeeklyAvailabilityLike): Record<string, AvailabilityRange[]> {
  const cleaned: Record<string, AvailabilityRange[]> = {}
  for (const [day, ranges] of Object.entries(availability)) {
    if (ranges) cleaned[day] = ranges.filter(isValidRange).map((r) => ({ start: r.start, end: r.end }))
  }
  return cleaned
}

/**
 * Weekday of a calendar date (`YYYY-MM-DD`). The date is already a calendar
 * date in the booking page's own time zone, so no zone conversion applies
 * (converting UTC midnight into a negative-offset zone lands on the previous
 * day and picks the wrong weekday's availability).
 */
export function weekdayOfDate(date: string): WeekdayName | null {
  const parsed = Date.parse(`${date}T00:00:00Z`)
  if (Number.isNaN(parsed)) return null
  return WEEKDAY_NAMES[new Date(parsed).getUTCDay()] ?? null
}

/** Number of leading blanks in a Monday-first month grid (Mon = 0 ... Sun = 6). */
export function mondayFirstOffset(jsWeekday: number): number {
  return (jsWeekday + 6) % 7
}

// -- Date overrides ----------------------------------------------------------

/** Availability for one calendar date (`YYYY-MM-DD`, page time zone). */
export interface DateOverrideLike {
  date: string
  slots: readonly AvailabilityRange[]
}

/**
 * The ranges that apply on a date. An override for that exact date REPLACES the
 * weekly availability (an override with no slots closes the day); without one
 * the weekday's ranges apply. Ranges that can never hold a slot are dropped.
 */
export function rangesForDate(
  date: string,
  weekly: WeeklyAvailabilityLike,
  overrides?: readonly DateOverrideLike[] | null,
): AvailabilityRange[] {
  const override = overrides?.find((o) => o.date === date)
  if (override) return override.slots.filter(isValidRange).map((r) => ({ start: r.start, end: r.end }))

  const weekday = weekdayOfDate(date)
  if (!weekday) return []
  return (weekly[weekday] ?? []).filter(isValidRange).map((r) => ({ start: r.start, end: r.end }))
}

// -- Booking window ----------------------------------------------------------

/** Days ahead a page accepts bookings when it does not say (the column default). */
export const DEFAULT_MAX_ADVANCE_DAYS = 60
/** Minutes of notice a page requires when it does not say (the column default). */
export const DEFAULT_MIN_NOTICE_MINUTES = 60

/** `date` (`YYYY-MM-DD`) moved by `days`, or null when `date` is malformed. */
export function addDaysToDate(date: string, days: number): string | null {
  const parsed = Date.parse(`${date}T00:00:00Z`)
  if (Number.isNaN(parsed)) return null
  return new Date(parsed + days * 86_400_000).toISOString().slice(0, 10)
}

/** The last date a page accepts bookings for, given today's date in the page time zone. */
export function lastBookableDate(todayInPageTz: string, maxAdvanceDays: number | null | undefined): string | null {
  return addDaysToDate(todayInPageTz, maxAdvanceDays ?? DEFAULT_MAX_ADVANCE_DAYS)
}

/** True when `date` lies further ahead than the page's `maxAdvance` allows. */
export function isBeyondMaxAdvance(
  date: string,
  todayInPageTz: string,
  maxAdvanceDays: number | null | undefined,
): boolean {
  const last = lastBookableDate(todayInPageTz, maxAdvanceDays)
  // Both are `YYYY-MM-DD`, so string order is date order.
  return last !== null && date > last
}
