import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@weldsuite/ui/components/button'
import { cn } from '@weldsuite/ui/lib/utils'
import { usePortal } from '@/components/portal-context'
import { addMonths, compareMonths, firstOfMonth, monthCells, monthOf, type Month } from '@/lib/calendar-days'
import { addDaysToDate } from '@/lib/availability'
import { formatCalendarDate } from '@/lib/zone'

export interface CalendarGridProps {
  /** The month shown. */
  month: Month
  onMonthChange: (month: Month) => void
  /** The picked date (`YYYY-MM-DD`). */
  selected: string | null
  /** The booker's today: nothing earlier can be picked. */
  today: string
  /** The last date the booking window reaches. */
  last: string
  /** Whether the page's rules leave room on a date. */
  isOpen: (date: string) => boolean
  /** Dates whose times turned out all taken. */
  emptyDays: Readonly<Record<string, true>>
  onSelect: (date: string) => void
}

/** A Monday, for the weekday names. */
const A_MONDAY = '2026-01-05'

/**
 * A month as a grid of days (the ARIA "date picker" grid): one tab stop, the
 * arrow keys move between days, Home and End go to the start and end of the
 * week, Page Up and Page Down to the other months. Days that cannot be booked
 * stay in the grid (aria-disabled), so the arrows never skip them; Enter and
 * Space pick an open one. At the edge of the booking window the arrows do
 * nothing, and the page scrolls as it normally would.
 */
export function CalendarGrid({ month, onMonthChange, selected, today, last, isOpen, emptyDays, onSelect }: Readonly<CalendarGridProps>) {
  const { t, intl } = usePortal()
  const titleId = useId()
  const hintId = useId()
  const gridRef = useRef<HTMLTableElement>(null)
  const focusAfterRender = useRef<string | null>(null)
  const [active, setActive] = useState<string | null>(null)

  const cells = useMemo(() => monthCells(month), [month])
  const weeks = useMemo(() => {
    const rows: Array<Array<string | null>> = []
    for (let i = 0; i < cells.length; i += 7) {
      const row = cells.slice(i, i + 7)
      while (row.length < 7) row.push(null)
      rows.push(row)
    }
    return rows
  }, [cells])
  const weekdays = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) => {
        const date = addDaysToDate(A_MONDAY, i) ?? A_MONDAY
        return {
          short: formatCalendarDate(date, intl, { weekday: 'short' }),
          long: formatCalendarDate(date, intl, { weekday: 'long' }),
        }
      }),
    [intl],
  )

  const pickable = (date: string) => date >= today && date <= last && isOpen(date) && !emptyDays[date]
  const inRange = (date: string) => date >= today && date <= last

  // The one tab stop: the day last focused, else the picked day, else today, else the first open day of the month.
  const days = cells.filter((cell): cell is string => cell !== null)
  const fallback = (selected && days.includes(selected) ? selected : null) ?? (days.includes(today) ? today : null) ?? days.find(pickable) ?? days[0] ?? null
  const tabbable = active && days.includes(active) ? active : fallback

  // After a key moved to another month, focus the day once it has rendered.
  useEffect(() => {
    const date = focusAfterRender.current
    if (!date) return
    const cell = gridRef.current?.querySelector<HTMLElement>(`[data-date="${date}"]`)
    if (cell) {
      focusAfterRender.current = null
      cell.focus()
      cell.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  })

  function move(from: string, to: string | null): boolean {
    if (!to || !inRange(to)) return false
    setActive(to)
    if (compareMonths(monthOf(to), month) !== 0) {
      focusAfterRender.current = to
      onMonthChange(monthOf(to))
    } else {
      const cell = gridRef.current?.querySelector<HTMLElement>(`[data-date="${to}"]`)
      cell?.focus()
      cell?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    return from !== to
  }

  function onKeyDown(event: KeyboardEvent<HTMLTableElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const target = event.target as HTMLElement
    const from = target.dataset.date
    if (!from) return
    // Monday-first week: the offset of this day from its Monday.
    const weekday = (new Date(`${from}T00:00:00Z`).getUTCDay() + 6) % 7
    let to: string | null
    switch (event.key) {
      case 'ArrowLeft':
        to = addDaysToDate(from, -1)
        break
      case 'ArrowRight':
        to = addDaysToDate(from, 1)
        break
      case 'ArrowUp':
        to = addDaysToDate(from, -7)
        break
      case 'ArrowDown':
        to = addDaysToDate(from, 7)
        break
      case 'Home':
        to = addDaysToDate(from, -weekday)
        break
      case 'End':
        to = addDaysToDate(from, 6 - weekday)
        break
      case 'PageUp':
      case 'PageDown': {
        const shifted = addMonths(monthOf(from), event.key === 'PageUp' ? -1 : 1)
        const day = Math.min(Number(from.slice(8)), new Date(Date.UTC(shifted.year, shifted.month, 0)).getUTCDate())
        to = `${firstOfMonth(shifted).slice(0, 8)}${String(day).padStart(2, '0')}`
        break
      }
      default:
        return
    }
    // Nothing to go to (the edge of the booking window): leave the key to the browser, which scrolls.
    if (move(from, to)) event.preventDefault()
  }

  const title = formatCalendarDate(firstOfMonth(month), intl, { month: 'long', year: 'numeric' })
  const canGoBack = compareMonths(month, monthOf(today)) > 0
  const canGoForward = compareMonths(month, monthOf(last)) < 0

  return (
    <div className="flex min-w-0 flex-col gap-3 p-4 md:p-6">
      <div className="flex items-center justify-between">
        <h2 id={titleId} className="text-lg font-semibold tabular-nums">
          {title}
        </h2>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t.calendar.previousMonth}
            disabled={!canGoBack}
            onClick={() => onMonthChange(addMonths(month, -1))}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t.calendar.nextMonth}
            disabled={!canGoForward}
            onClick={() => onMonthChange(addMonths(month, 1))}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
      </div>

      <p id={hintId} className="sr-only">
        {t.calendar.hint}
      </p>
      <table ref={gridRef} role="grid" aria-labelledby={titleId} aria-describedby={hintId} onKeyDown={onKeyDown} className="w-full table-fixed border-separate border-spacing-1">
        <thead>
          <tr>
            {weekdays.map((day) => (
              <th key={day.long} scope="col" abbr={day.long} className="pb-2 text-center text-xs font-medium text-muted-foreground uppercase">
                {day.short}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week, row) => (
            <tr key={row}>
              {week.map((date, column) =>
                date ? (
                  <DayCell
                    key={date}
                    date={date}
                    selected={date === selected}
                    pickable={pickable(date)}
                    isToday={date === today}
                    tabbable={date === tabbable}
                    onFocus={() => setActive(date)}
                    onPick={() => onSelect(date)}
                  />
                ) : (
                  <td key={`blank-${column}`} role="gridcell" aria-hidden="true" />
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

interface DayCellProps {
  date: string
  selected: boolean
  pickable: boolean
  isToday: boolean
  tabbable: boolean
  onFocus: () => void
  onPick: () => void
}

function DayCell({ date, selected, pickable, isToday, tabbable, onFocus, onPick }: Readonly<DayCellProps>) {
  const { t, fill, intl } = usePortal()
  const full = formatCalendarDate(date, intl, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  let label = full
  if (!pickable) label = fill(t.calendar.unavailable, { date: full })
  else if (isToday) label = fill(t.calendar.today, { date: full })
  let look = 'cursor-default text-muted-foreground/60'
  if (selected) look = 'accent-fill font-semibold'
  else if (pickable) look = 'bg-muted font-medium hover:bg-muted/70'
  return (
    <td role="gridcell" aria-selected={selected} className="p-0 text-center">
      <button
        type="button"
        data-date={date}
        tabIndex={tabbable ? 0 : -1}
        aria-label={label}
        aria-disabled={!pickable}
        onFocus={onFocus}
        onClick={() => {
          if (pickable) onPick()
        }}
        className={cn(
          'relative mx-auto flex aspect-square w-full min-w-9 items-center justify-center rounded-md text-sm tabular-nums outline-none transition-colors',
          'focus-visible:ring-ring/60 focus-visible:ring-[3px]',
          look,
        )}
      >
        <span aria-hidden="true">{Number(date.slice(8))}</span>
        {isToday ? <span aria-hidden="true" className="absolute bottom-1.5 left-1/2 size-1 -translate-x-1/2 rounded-full bg-current" /> : null}
      </button>
    </td>
  )
}
