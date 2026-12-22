/**
 * Time zone arithmetic on `Intl`, which every supported browser has (the old
 * portal used date-fns-tz). Dates are `YYYY-MM-DD` strings, instants are
 * `Date`s, zones are IANA names. Nothing here depends on the browser's own
 * zone.
 */

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

/** True for a real `YYYY-MM-DD` calendar date. */
export function isCalendarDate(value: string): boolean {
  const match = CALENDAR_DATE.exec(value)
  if (!match) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

/** Whether `Intl` knows this zone. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}

/** The zone the browser reports, or null. */
export function browserTimeZone(): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    return zone && isValidTimeZone(zone) ? zone : null
  } catch {
    return null
  }
}

const partsFormatters = new Map<string, Intl.DateTimeFormat>()

function partsOf(instant: Date, timeZone: string): Record<string, number> {
  let format = partsFormatters.get(timeZone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    partsFormatters.set(timeZone, format)
  }
  const out: Record<string, number> = {}
  for (const part of format.formatToParts(instant)) {
    if (part.type !== 'literal') out[part.type] = Number(part.value)
  }
  return out
}

/** The zone's offset from UTC at an instant, in minutes (Amsterdam in summer: 120). */
export function zoneOffsetMinutes(timeZone: string, instant: Date): number {
  const p = partsOf(instant, timeZone)
  const wall = Date.UTC(p.year ?? 1970, (p.month ?? 1) - 1, p.day ?? 1, p.hour ?? 0, p.minute ?? 0, p.second ?? 0)
  // Drop the milliseconds: the wall clock has none.
  return Math.round((wall - Math.floor(instant.getTime() / 1000) * 1000) / 60_000)
}

/** The calendar date (`YYYY-MM-DD`) of an instant in a zone. */
export function dateInZone(instant: Date, timeZone: string): string {
  const p = partsOf(instant, timeZone)
  const pad = (n: number | undefined, width: number) => String(n ?? 0).padStart(width, '0')
  return `${pad(p.year, 4)}-${pad(p.month, 2)}-${pad(p.day, 2)}`
}

/**
 * The instant of a wall-clock time (`HH:MM`) on a date in a zone. A time the
 * clock skips (spring forward) lands after the gap; a time it repeats (fall
 * back) is the later of the two.
 */
export function zonedTimeToInstant(date: string, time: string, timeZone: string): Date {
  const [year = 1970, month = 1, day = 1] = date.split('-').map(Number)
  const [hour = 0, minute = 0] = time.split(':').map(Number)
  const wall = Date.UTC(year, month - 1, day, hour, minute)
  // Guess with the offset at the wall time read as UTC, then correct once.
  const guess = wall - zoneOffsetMinutes(timeZone, new Date(wall)) * 60_000
  return new Date(wall - zoneOffsetMinutes(timeZone, new Date(guess)) * 60_000)
}

/** The page-zone dates whose slots can fall on `date` in the booker's zone. */
export function pageDatesForBookerDay(date: string, bookerZone: string, pageZone: string): string[] {
  if (bookerZone === pageZone) return [date]
  const noon = zonedTimeToInstant(date, '12:00', bookerZone)
  const diff = zoneOffsetMinutes(bookerZone, noon) - zoneOffsetMinutes(pageZone, noon)
  const before = shiftDate(date, -1)
  const after = shiftDate(date, 1)
  // The booker is ahead of the page: their morning is the page's previous evening.
  if (diff > 0 && before) return [before, date]
  if (diff < 0 && after) return [date, after]
  return [date]
}

/** `date` moved by `days` (a date in, a date out). */
export function shiftDate(date: string, days: number): string | null {
  const parsed = Date.parse(`${date}T00:00:00Z`)
  if (Number.isNaN(parsed)) return null
  return new Date(parsed + days * 86_400_000).toISOString().slice(0, 10)
}

export interface TimedSlot {
  start: string
  end: string
  available: boolean
}

/** The slots that start on `date` in the booker's zone, earliest first, each once. */
export function slotsOfBookerDay<T extends TimedSlot>(slots: readonly T[], date: string, bookerZone: string): T[] {
  const seen = new Set<number>()
  const out: T[] = []
  for (const slot of slots) {
    const start = new Date(slot.start)
    const time = start.getTime()
    if (Number.isNaN(time) || seen.has(time) || dateInZone(start, bookerZone) !== date) continue
    seen.add(time)
    out.push(slot)
  }
  return out.sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime())
}

/** A time such as `14:30` or `2:30 PM`, in a zone, written in a locale. */
export function formatTime(instant: Date, timeZone: string, intl: string, use24h: boolean): string {
  return new Intl.DateTimeFormat(intl, { timeZone, hour: 'numeric', minute: '2-digit', hour12: !use24h }).format(instant)
}

/** A date such as `Tuesday, May 5, 2026`, in a zone, written in a locale. */
export function formatDate(instant: Date, timeZone: string, intl: string): string {
  return new Intl.DateTimeFormat(intl, { timeZone, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }).format(instant)
}

/** A calendar date (`YYYY-MM-DD`) written in a locale: it has no zone, so it is read as UTC. */
export function formatCalendarDate(date: string, intl: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(intl, { ...options, timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`))
}

/** The IANA zones the browser knows, with the given ones always among them. */
export function knownTimeZones(extra: readonly string[] = []): string[] {
  let zones: string[] = []
  try {
    const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf
    if (supported) zones = supported.call(Intl, 'timeZone')
  } catch {
    zones = []
  }
  const all = new Set(zones)
  all.add('UTC')
  for (const zone of extra) if (isValidTimeZone(zone)) all.add(zone)
  return [...all].sort((a, b) => a.localeCompare(b))
}

/** The offset as `UTC+02:00`, at an instant. */
export function offsetLabel(timeZone: string, instant: Date): string {
  const minutes = zoneOffsetMinutes(timeZone, instant)
  const sign = minutes < 0 ? '-' : '+'
  const abs = Math.abs(minutes)
  return `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`
}
