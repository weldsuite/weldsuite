import { describe, expect, it } from 'vitest'
import {
  dateInZone,
  isCalendarDate,
  isValidTimeZone,
  pageDatesForBookerDay,
  shiftDate,
  slotsOfBookerDay,
  zoneOffsetMinutes,
  zonedTimeToInstant,
} from '@/lib/zone'

describe('time zone arithmetic', () => {
  it('reads offsets with daylight saving', () => {
    expect(zoneOffsetMinutes('Europe/Amsterdam', new Date('2026-07-01T12:00:00Z'))).toBe(120)
    expect(zoneOffsetMinutes('Europe/Amsterdam', new Date('2026-12-01T12:00:00Z'))).toBe(60)
    expect(zoneOffsetMinutes('America/New_York', new Date('2026-12-01T12:00:00Z'))).toBe(-300)
  })

  it('converts a wall-clock time to an instant', () => {
    expect(zonedTimeToInstant('2026-12-24', '09:00', 'Europe/Amsterdam').toISOString()).toBe('2026-12-24T08:00:00.000Z')
    expect(zonedTimeToInstant('2026-07-01', '09:00', 'Europe/Amsterdam').toISOString()).toBe('2026-07-01T07:00:00.000Z')
    expect(zonedTimeToInstant('2026-12-24', '09:00', 'Asia/Kolkata').toISOString()).toBe('2026-12-24T03:30:00.000Z')
  })

  it('puts a skipped spring-forward time after the gap and a repeated time at the later one', () => {
    // 2026-03-29 02:30 does not exist in Amsterdam (02:00 jumps to 03:00).
    expect(zonedTimeToInstant('2026-03-29', '02:30', 'Europe/Amsterdam').toISOString()).toBe('2026-03-29T01:30:00.000Z')
    // 2026-10-25 02:30 happens twice; the later one is CET (+1).
    expect(zonedTimeToInstant('2026-10-25', '02:30', 'Europe/Amsterdam').toISOString()).toBe('2026-10-25T01:30:00.000Z')
  })

  it('names the date of an instant in a zone', () => {
    const instant = new Date('2026-12-24T23:30:00Z')
    expect(dateInZone(instant, 'UTC')).toBe('2026-12-24')
    expect(dateInZone(instant, 'Europe/Amsterdam')).toBe('2026-12-25')
    expect(dateInZone(instant, 'America/Los_Angeles')).toBe('2026-12-24')
  })

  it('validates dates and zones', () => {
    expect(isCalendarDate('2026-02-29')).toBe(false)
    expect(isCalendarDate('2026-02-28')).toBe(true)
    expect(isValidTimeZone('Europe/Amsterdam')).toBe(true)
    expect(isValidTimeZone('Mars/Olympus')).toBe(false)
    expect(shiftDate('2026-12-31', 1)).toBe('2027-01-01')
    expect(shiftDate('nope', 1)).toBeNull()
  })
})

describe("a booker's day against the page's days", () => {
  it('is the same day in the same zone', () => {
    expect(pageDatesForBookerDay('2026-12-24', 'Europe/Amsterdam', 'Europe/Amsterdam')).toEqual(['2026-12-24'])
  })

  it("needs the page's previous day when the booker is ahead, the next when behind", () => {
    expect(pageDatesForBookerDay('2026-12-24', 'Asia/Tokyo', 'Europe/Amsterdam')).toEqual(['2026-12-23', '2026-12-24'])
    expect(pageDatesForBookerDay('2026-12-24', 'America/Los_Angeles', 'Europe/Amsterdam')).toEqual(['2026-12-24', '2026-12-25'])
  })

  it("keeps the slots that start on the booker's day, once each, earliest first", () => {
    const slot = (start: string) => ({ start, end: start, available: true })
    const slots = [slot('2026-12-24T22:00:00Z'), slot('2026-12-23T22:30:00Z'), slot('2026-12-24T08:00:00Z'), slot('2026-12-24T08:00:00Z'), slot('2026-12-24T15:00:00Z')]
    // In Tokyo (+9) the 24th runs from 2026-12-23T15:00Z to 2026-12-24T15:00Z.
    expect(slotsOfBookerDay(slots, '2026-12-24', 'Asia/Tokyo').map((s) => s.start)).toEqual([
      '2026-12-23T22:30:00Z',
      '2026-12-24T08:00:00Z',
    ])
  })
})
