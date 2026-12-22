import { cleanup, fireEvent, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CalendarGrid } from '@/components/calendar-grid'
import type { Month } from '@/lib/calendar-days'
import { renderInPortal, t } from './render'

const today = '2026-12-21'
const last = '2027-02-15'
/** Weekdays only. */
const isOpen = (date: string) => {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  return weekday !== 0 && weekday !== 6
}

/** The grid with its month kept the way the booking page keeps it. */
function Grid({ onSelect, emptyDays = {} }: Readonly<{ onSelect: (date: string) => void; emptyDays?: Record<string, true> }>) {
  const [month, setMonth] = useState<Month>({ year: 2026, month: 12 })
  return <CalendarGrid month={month} onMonthChange={setMonth} selected={null} today={today} last={last} isOpen={isOpen} emptyDays={emptyDays} onSelect={onSelect} />
}

const cell = (date: string) => document.querySelector<HTMLElement>(`[data-date="${date}"]`)!
const focused = () => (document.activeElement as HTMLElement | null)?.dataset.date

function press(key: string, init: Partial<KeyboardEventInit> = {}) {
  return fireEvent.keyDown(document.activeElement!, { key, ...init })
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  cleanup()
})

describe('the month grid', () => {
  it('moves by day and week with the arrows, and to the week\'s ends with Home and End', () => {
    renderInPortal(<Grid onSelect={vi.fn()} />)
    cell('2026-12-23').focus()
    press('ArrowRight')
    expect(focused()).toBe('2026-12-24')
    press('ArrowDown')
    expect(focused()).toBe('2026-12-31')
    press('ArrowUp')
    expect(focused()).toBe('2026-12-24')
    press('ArrowLeft')
    expect(focused()).toBe('2026-12-23')
    press('Home')
    expect(focused()).toBe('2026-12-21')
    press('End')
    expect(focused()).toBe('2026-12-27')
  })

  it('stays put at the edge of the booking window and ignores other keys', () => {
    renderInPortal(<Grid onSelect={vi.fn()} />)
    cell(today).focus()
    // A key with nowhere to go is left to the browser.
    expect(press('ArrowLeft')).toBe(true)
    expect(focused()).toBe(today)
    press('ArrowRight', { ctrlKey: true })
    press('a')
    expect(focused()).toBe(today)
  })

  it('turns the month with Page Down and Page Up, focusing the same day there', () => {
    renderInPortal(<Grid onSelect={vi.fn()} />)
    cell('2026-12-31').focus()
    // Page Down from the page's last day of December lands on 31 January.
    expect(press('PageDown')).toBe(false)
    expect(screen.getByRole('heading', { name: /January 2027/ })).toBeTruthy()
    expect(focused()).toBe('2027-01-31')
    press('PageUp')
    expect(screen.getByRole('heading', { name: /December 2026/ })).toBeTruthy()
    expect(focused()).toBe('2026-12-31')
  })

  it('turns the month with its buttons, within the booking window', () => {
    renderInPortal(<Grid onSelect={vi.fn()} />)
    const previous = screen.getByRole('button', { name: t.calendar.previousMonth }) as HTMLButtonElement
    const next = screen.getByRole('button', { name: t.calendar.nextMonth }) as HTMLButtonElement
    expect(previous.disabled).toBe(true)
    fireEvent.click(next)
    fireEvent.click(next)
    expect(screen.getByRole('heading', { name: /February 2027/ })).toBeTruthy()
    expect(next.disabled).toBe(true)
    fireEvent.click(previous)
    expect(screen.getByRole('heading', { name: /January 2027/ })).toBeTruthy()
  })

  it('picks only an open day with free times', () => {
    const onSelect = vi.fn()
    renderInPortal(<Grid onSelect={onSelect} emptyDays={{ '2026-12-24': true }} />)
    fireEvent.click(cell('2026-12-26'))
    fireEvent.click(cell('2026-12-24'))
    fireEvent.click(cell('2026-12-20'))
    expect(onSelect).not.toHaveBeenCalled()
    expect(cell('2026-12-26').getAttribute('aria-label')).toContain('Saturday')
    fireEvent.click(cell('2026-12-23'))
    expect(onSelect).toHaveBeenCalledWith('2026-12-23')
  })
})
