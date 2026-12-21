import { describe, expect, it } from 'vitest'
import { addMonths, compareMonths, daysInMonth, firstOpenDay, isDayOpen, lastWindowDay, monthCells, monthOf, type BookingRules } from '@/lib/calendar-days'
import { info } from './fixtures'

const rules: BookingRules = {
  timezone: 'Europe/Amsterdam',
  availability: info.page.availability,
  dateOverrides: [],
  duration: 30,
  minNotice: 60,
  maxAdvance: 60,
}
// Monday 2026-12-21, 10:00 in Amsterdam.
const now = new Date('2026-12-21T09:00:00Z')

describe('months', () => {
  it('moves across years', () => {
    expect(addMonths({ year: 2026, month: 12 }, 1)).toEqual({ year: 2027, month: 1 })
    expect(addMonths({ year: 2026, month: 1 }, -1)).toEqual({ year: 2025, month: 12 })
    expect(compareMonths(monthOf('2026-12-31'), { year: 2027, month: 1 })).toBeLessThan(0)
    expect(daysInMonth({ year: 2028, month: 2 })).toBe(29)
  })

  it('lays the days out Monday first, with blanks', () => {
    const cells = monthCells({ year: 2026, month: 12 })
    // 1 December 2026 is a Tuesday: one blank first.
    expect(cells[0]).toBeNull()
    expect(cells[1]).toBe('2026-12-01')
    expect(cells.filter(Boolean)).toHaveLength(31)
  })
})

describe('which days can be booked', () => {
  it('closes weekends and days outside the window', () => {
    expect(isDayOpen('2026-12-26', rules, 'Europe/Amsterdam', now)).toBe(false) // Saturday
    expect(isDayOpen('2026-12-23', rules, 'Europe/Amsterdam', now)).toBe(true)
    expect(isDayOpen('2026-12-20', rules, 'Europe/Amsterdam', now)).toBe(false) // past
    expect(isDayOpen('2027-04-01', rules, 'Europe/Amsterdam', now)).toBe(false) // beyond 60 days
  })

  it('counts minimum notice: today is open only while a slot still fits', () => {
    expect(isDayOpen('2026-12-21', rules, 'Europe/Amsterdam', now)).toBe(true)
    expect(isDayOpen('2026-12-21', rules, 'Europe/Amsterdam', new Date('2026-12-21T15:45:00Z'))).toBe(false)
  })

  it('lets a date override open or close a day', () => {
    const withOverrides: BookingRules = {
      ...rules,
      dateOverrides: [
        { date: '2026-12-26', slots: [{ start: '10:00', end: '12:00' }] },
        { date: '2026-12-23', slots: [] },
      ],
    }
    expect(isDayOpen('2026-12-26', withOverrides, 'Europe/Amsterdam', now)).toBe(true)
    expect(isDayOpen('2026-12-23', withOverrides, 'Europe/Amsterdam', now)).toBe(false)
  })

  it('finds the first open day and the end of the window', () => {
    expect(firstOpenDay('2026-12-26', rules, 'Europe/Amsterdam', now)).toBe('2026-12-28')
    expect(firstOpenDay('2026-12-21', { ...rules, availability: {} }, 'Europe/Amsterdam', now)).toBeNull()
    expect(lastWindowDay(rules, 'Europe/Amsterdam', now)).toBe('2027-02-20')
  })

  it("reads the days in the booker's zone", () => {
    // 23 Dec in Tokyo starts on the page's 22nd evening: both page days count.
    expect(isDayOpen('2026-12-23', rules, 'Asia/Tokyo', now)).toBe(true)
  })
})
