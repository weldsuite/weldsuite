import { describe, expect, it } from 'vitest'
import { googleCalendarUrl, icsFile } from '@/lib/calendar-links'

const entry = {
  title: 'Intro; call, with commas',
  start: '2026-12-23T09:00:00Z',
  end: '2026-12-23T09:30:00Z',
  location: 'https://meet.example.org/x',
  details: 'Line one\nLine two',
  uid: 'bk_1',
}

describe('calendar links', () => {
  it('writes an .ics with CRLF lines, UTC times and escaped text', () => {
    const ics = icsFile(entry, new Date('2026-12-21T09:00:00Z'))
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true)
    expect(ics).toContain('DTSTART:20261223T090000Z')
    expect(ics).toContain('DTEND:20261223T093000Z')
    expect(ics).toContain('SUMMARY:Intro\\; call\\, with commas')
    expect(ics).toContain('DESCRIPTION:Line one\\nLine two')
    expect(ics.split('\r\n').every((line) => line.length <= 75)).toBe(true)
  })

  it('builds a Google Calendar link', () => {
    const url = new URL(googleCalendarUrl(entry))
    expect(url.origin).toBe('https://calendar.google.com')
    expect(url.searchParams.get('dates')).toBe('20261223T090000Z/20261223T093000Z')
    expect(url.searchParams.get('location')).toBe(entry.location)
  })
})
