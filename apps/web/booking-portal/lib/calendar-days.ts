/**
 * Which days of the month grid are offered. The server decides the slots; this
 * works out from the page's rules which days can never have one (no hours that
 * day, an override that closes it, past the booking window, inside the minimum
 * notice), so the grid greys them. A day shown here can still turn out empty
 * once its slots are fetched; the grid greys it then.
 */
import {
  addDaysToDate,
  DEFAULT_MAX_ADVANCE_DAYS,
  DEFAULT_MIN_NOTICE_MINUTES,
  isBeyondMaxAdvance,
  minutesOfDay,
  mondayFirstOffset,
  rangesForDate,
  type DateOverrideLike,
  type WeeklyAvailabilityLike,
} from '@/lib/availability'
import { dateInZone, pageDatesForBookerDay, zonedTimeToInstant } from '@/lib/zone'

/** What a booking page says about when it can be booked. */
export interface BookingRules {
  /** IANA zone the weekly hours and overrides are written in. */
  timezone: string
  availability: WeeklyAvailabilityLike
  dateOverrides: readonly DateOverrideLike[]
  /** Minutes. */
  duration: number
  /** Minutes of notice; null is the column default. */
  minNotice: number | null
  /** Days ahead; null is the column default. */
  maxAdvance: number | null
}

/** A month, with `month` from 1 to 12. */
export interface Month {
  year: number
  month: number
}

export function monthOf(date: string): Month {
  const [year = 1970, month = 1] = date.split('-').map(Number)
  return { year, month }
}

export function addMonths(value: Month, delta: number): Month {
  const index = value.year * 12 + (value.month - 1) + delta
  return { year: Math.floor(index / 12), month: (index % 12) + 1 }
}

export function compareMonths(a: Month, b: Month): number {
  return a.year * 12 + a.month - (b.year * 12 + b.month)
}

export function firstOfMonth(value: Month): string {
  return `${String(value.year).padStart(4, '0')}-${String(value.month).padStart(2, '0')}-01`
}

export function daysInMonth(value: Month): number {
  return new Date(Date.UTC(value.year, value.month, 0)).getUTCDate()
}

/** The cells of a Monday-first month grid: `null` for the blanks before the 1st, then each date. */
export function monthCells(value: Month): Array<string | null> {
  const first = new Date(Date.UTC(value.year, value.month - 1, 1))
  const cells: Array<string | null> = Array.from({ length: mondayFirstOffset(first.getUTCDay()) }, () => null)
  const prefix = firstOfMonth(value).slice(0, 8)
  for (let day = 1; day <= daysInMonth(value); day++) cells.push(`${prefix}${String(day).padStart(2, '0')}`)
  return cells
}

/** Whether some hours of the page-zone date `pageDate` can still be booked at `now`. */
function pageDateOpen(pageDate: string, rules: BookingRules, now: Date): boolean {
  if (isBeyondMaxAdvance(pageDate, dateInZone(now, rules.timezone), rules.maxAdvance)) return false
  const ranges = rangesForDate(pageDate, rules.availability, rules.dateOverrides)
  const notice = (rules.minNotice ?? DEFAULT_MIN_NOTICE_MINUTES) * 60_000
  const earliest = now.getTime() + notice
  const need = rules.duration * 60_000
  return ranges.some((range) => {
    if (minutesOfDay(range.start) === null) return false
    const start = zonedTimeToInstant(pageDate, range.start, rules.timezone).getTime()
    const end = zonedTimeToInstant(pageDate, range.end, rules.timezone).getTime()
    return end - Math.max(start, earliest) >= need
  })
}

/** Whether a day of the booker's calendar can have slots, by the page's rules alone. */
export function isDayOpen(date: string, rules: BookingRules, bookerZone: string, now: Date): boolean {
  return pageDatesForBookerDay(date, bookerZone, rules.timezone).some((pageDate) => pageDateOpen(pageDate, rules, now))
}

/** The first day on or after `from` (a booker date) that can have slots, within the window, or null. */
export function firstOpenDay(from: string, rules: BookingRules, bookerZone: string, now: Date): string | null {
  const horizon = (rules.maxAdvance ?? DEFAULT_MAX_ADVANCE_DAYS) + 2
  for (let i = 0; i <= horizon; i++) {
    const date = addDaysToDate(from, i)
    if (date && isDayOpen(date, rules, bookerZone, now)) return date
  }
  return null
}

/** The last booker-zone day the window reaches. */
export function lastWindowDay(rules: BookingRules, bookerZone: string, now: Date): string {
  const today = dateInZone(now, bookerZone)
  return addDaysToDate(today, (rules.maxAdvance ?? DEFAULT_MAX_ADVANCE_DAYS) + 1) ?? today
}
