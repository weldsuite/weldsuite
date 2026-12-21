import { Loader2 } from 'lucide-react'
import { Button } from '@weldsuite/ui/components/button'
import { cn } from '@weldsuite/ui/lib/utils'
import { usePortal } from '@/components/portal-context'
import type { Slot } from '@/lib/contract'
import { formatCalendarDate, formatTime } from '@/lib/zone'

export interface SlotListProps {
  /** The picked date, in the booker's zone. */
  date: string | null
  status: 'idle' | 'loading' | 'ready' | 'failed'
  slots: readonly Slot[]
  /** The booker's zone. */
  timezone: string
  use24h: boolean
  onUse24hChange: (use24h: boolean) => void
  /** While a booking is moved: the start of its current time, shown as "Current" and not pickable. */
  currentStart: string | null
  onPick: (slot: Slot) => void
}

/** The times of the picked day, in the booker's zone. */
export function SlotList({ date, status, slots, timezone, use24h, onUse24hChange, currentStart, onPick }: Readonly<SlotListProps>) {
  const { t, fill, intl } = usePortal()
  const open = slots.filter((slot) => slot.available)
  const day = date ? formatCalendarDate(date, intl, { weekday: 'long', month: 'long', day: 'numeric' }) : ''
  const currentTime = currentStart ? new Date(currentStart).getTime() : null

  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-3 p-4 md:p-6">
      {date ? (
        <>
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-medium tabular-nums">{fill(t.slots.heading, { date: day })}</h2>
            <div role="group" aria-label={t.slots.timeFormat} className="flex shrink-0 rounded-md border p-0.5">
              {([false, true] as const).map((is24) => (
                <Button
                  key={String(is24)}
                  type="button"
                  size="xs"
                  variant={use24h === is24 ? 'secondary' : 'ghost'}
                  aria-pressed={use24h === is24}
                  onClick={() => onUse24hChange(is24)}
                  className="tabular-nums"
                >
                  {is24 ? t.slots.format24 : t.slots.format12}
                </Button>
              ))}
            </div>
          </div>
          <div aria-busy={status === 'loading'}>
            {status === 'loading' ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                {t.slots.loading}
              </p>
            ) : null}
            {status === 'failed' ? <p className="text-sm text-muted-foreground">{t.slots.loadFailed}</p> : null}
            {status === 'ready' && open.length === 0 ? <p className="text-sm text-muted-foreground text-pretty">{t.slots.none}</p> : null}
            {status === 'ready' && open.length > 0 ? (
              <ul className="flex max-h-[22rem] flex-col gap-2 overflow-y-auto pe-1">
                {open.map((slot) => {
                  const start = new Date(slot.start)
                  const time = formatTime(start, timezone, intl, use24h)
                  const isCurrent = currentTime !== null && start.getTime() === currentTime
                  return (
                    <li key={slot.start}>
                      <button
                        type="button"
                        disabled={isCurrent}
                        aria-label={fill(t.slots.pickLabel, { time, date: day })}
                        onClick={() => onPick(slot)}
                        className={cn(
                          'w-full rounded-md border px-3 py-2.5 text-center text-sm font-medium tabular-nums outline-none transition-colors',
                          'hover:bg-muted focus-visible:ring-ring/60 focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-60',
                        )}
                      >
                        {time}
                        {isCurrent ? <span className="ms-2 text-xs font-normal text-muted-foreground">{t.slots.current}</span> : null}
                      </button>
                    </li>
                  )
                })}
              </ul>
            ) : null}
          </div>
          <p className="sr-only" role="status">
            {status === 'ready' && open.length > 0 ? fill(t.slots.announce, { count: open.length, date: day }) : ''}
          </p>
        </>
      ) : (
        <p className="text-sm text-muted-foreground text-pretty">{t.slots.pickDate}</p>
      )}
    </div>
  )
}
