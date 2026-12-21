/**
 * "Add to calendar" for the confirmation: a Google Calendar template link and
 * an .ics file (Apple Calendar, Outlook and the rest). Guests are external
 * people, so there is deliberately no WeldCalendar option: the booking is
 * already on the host's calendar.
 */

export interface CalendarEntry {
  title: string
  /** ISO instants. */
  start: string
  end: string
  /** Where it takes place: the join link for a video booking. */
  location: string | null
  /** Free text shown in the entry. */
  details: string
  /** A stable id for the entry, so adding it twice updates it. */
  uid: string
}

/** `20260505T130000Z`. */
function basic(instant: Date): string {
  return instant.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

function escapeIcs(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;')
}

/** Lines longer than 75 octets are folded, as RFC 5545 asks. */
function fold(line: string): string {
  const out: string[] = []
  let rest = line
  while (new TextEncoder().encode(rest).length > 75) {
    let cut = 75
    // Keep a surrogate pair or a multi-byte character whole.
    while (new TextEncoder().encode(rest.slice(0, cut)).length > 75) cut--
    out.push(rest.slice(0, cut))
    rest = ` ${rest.slice(cut)}`
  }
  out.push(rest)
  return out.join('\r\n')
}

export function googleCalendarUrl(entry: CalendarEntry): string {
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: entry.title,
    dates: `${basic(new Date(entry.start))}/${basic(new Date(entry.end))}`,
    details: entry.details,
  })
  if (entry.location) params.set('location', entry.location)
  return `https://calendar.google.com/calendar/render?${params.toString()}`
}

/** The text of an .ics file with one event. */
export function icsFile(entry: CalendarEntry, now: Date = new Date()): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//WeldSuite//Booking//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${entry.uid}@weldsuite`,
    `DTSTAMP:${basic(now)}`,
    `DTSTART:${basic(new Date(entry.start))}`,
    `DTEND:${basic(new Date(entry.end))}`,
    `SUMMARY:${escapeIcs(entry.title)}`,
    `DESCRIPTION:${escapeIcs(entry.details)}`,
    ...(entry.location ? [`LOCATION:${escapeIcs(entry.location)}`] : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return `${lines.map(fold).join('\r\n')}\r\n`
}

/** A `data:` link that downloads the .ics (no blob URL to revoke, nothing for the CSP to allow beyond `data:`). */
export function icsDataUrl(entry: CalendarEntry, now?: Date): string {
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(icsFile(entry, now))}`
}
