import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react'
import { Button } from '@weldsuite/ui/components/button'
import { usePortal } from '@/components/portal-context'
import { dropSlot, moveItem, slotToIndex } from '@/lib/poll-answer'

interface RankingListProps {
  options: readonly { id: string; label: string }[]
  /** Option ids, best first. */
  order: readonly string[]
  onChange: (order: string[]) => void
  /** Called with a sentence for the polite live region ("X is now number 2 of 4"). */
  onAnnounce: (message: string) => void
  disabled?: boolean
}

interface Drag {
  pointerId: number
  from: number
  startY: number
  slot: number
}

/** Where the line shows while dragging: above the item the dragged one would land before, or below the last item for the end. Nothing for the item's own place. */
function dropMarker(drag: Drag | null, index: number, count: number): 'before' | 'after' | undefined {
  if (!drag || index === drag.from || drag.slot === drag.from || drag.slot === drag.from + 1) return undefined
  if (drag.slot === index) return 'before'
  if (drag.slot === count && index === count - 1) return 'after'
  return undefined
}

/**
 * Ranking by drag, by the buttons on each item, or by Alt with the arrow keys
 * on its handle. Dragging marks where the item would land and moves it once, on
 * release; Escape puts it back.
 */
export function RankingList({ options, order, onChange, onAnnounce, disabled = false }: Readonly<RankingListProps>) {
  const { t, fill } = usePortal()
  const labels = new Map(options.map((o) => [o.id, o.label]))
  const items = useRef<(HTMLLIElement | null)[]>([])
  const [drag, setDrag] = useState<Drag | null>(null)
  const [offset, setOffset] = useState(0)

  const label = (id: string) => labels.get(id) ?? id

  const move = (from: number, to: number, focusHandle: boolean) => {
    const target = Math.max(0, Math.min(order.length - 1, to))
    if (target === from) return
    const id = order[from] as string
    onChange(moveItem(order, from, target))
    onAnnounce(fill(t.poll.moved, { option: label(id), position: target + 1, total: order.length }))
    if (focusHandle) {
      // The item keeps its element (keyed by id); focus its handle again once React has moved it.
      requestAnimationFrame(() => items.current[target]?.querySelector<HTMLElement>('[data-handle]')?.focus({ preventScroll: true }))
    }
  }

  const onKeyDown = (event: KeyboardEvent, index: number) => {
    if (!event.altKey) return
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      move(index, index - 1, true)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      move(index, index + 1, true)
    }
  }

  const midpoints = () =>
    items.current.slice(0, order.length).map((el) => {
      const rect = el?.getBoundingClientRect()
      return rect ? rect.top + rect.height / 2 : 0
    })

  const endDrag = (commit: boolean) => {
    document.body.classList.remove('wp-dragging')
    if (drag && commit) move(drag.from, slotToIndex(drag.from, drag.slot), false)
    setDrag(null)
    setOffset(0)
  }

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>, index: number) => {
    if (disabled || event.button !== 0 || drag) return
    event.currentTarget.setPointerCapture(event.pointerId)
    document.body.classList.add('wp-dragging')
    setDrag({ pointerId: event.pointerId, from: index, startY: event.clientY, slot: index })
  }

  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (!drag || event.pointerId !== drag.pointerId) return
    setOffset(event.clientY - drag.startY)
    setDrag({ ...drag, slot: dropSlot(midpoints(), event.clientY, drag.from) })
  }

  const onPointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    if (!drag || event.pointerId !== drag.pointerId) return
    endDrag(true)
  }

  const onHandleKeyDown = (event: KeyboardEvent, index: number) => {
    if (event.key === 'Escape' && drag) {
      event.preventDefault()
      endDrag(false)
      return
    }
    onKeyDown(event, index)
  }

  return (
    <ol className="flex flex-col gap-2">
      {order.map((id, index) => {
        const marker = dropMarker(drag, index, order.length)
        const name = label(id)
        return (
          <li
            key={id}
            ref={(el) => {
              items.current[index] = el
            }}
            className="wp-rank-item flex items-center gap-2 rounded-lg border bg-card p-2"
            data-dragging={drag?.from === index}
            data-drop={marker}
            style={drag?.from === index ? { translate: `0 ${offset}px` } : undefined}
          >
            <button
              type="button"
              data-handle
              className="wp-rank-handle inline-flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
              aria-label={fill(t.poll.dragHandle, { option: name })}
              disabled={disabled}
              onPointerDown={(e) => onPointerDown(e, index)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={() => endDrag(false)}
              onLostPointerCapture={() => drag && endDrag(false)}
              onKeyDown={(e) => onHandleKeyDown(e, index)}
            >
              <GripVertical aria-hidden="true" />
            </button>
            <span className="w-6 shrink-0 text-center text-sm tabular-nums text-muted-foreground" aria-hidden="true">
              {index + 1}
            </span>
            <span className="min-w-0 flex-1 break-words text-sm">{name}</span>
            <Button type="button" variant="ghost" size="icon-sm" disabled={disabled || index === 0} aria-label={fill(t.poll.moveUp, { option: name })} onClick={() => move(index, index - 1, true)}>
              <ArrowUp aria-hidden="true" />
            </Button>
            <Button type="button" variant="ghost" size="icon-sm" disabled={disabled || index === order.length - 1} aria-label={fill(t.poll.moveDown, { option: name })} onClick={() => move(index, index + 1, true)}>
              <ArrowDown aria-hidden="true" />
            </Button>
          </li>
        )
      })}
    </ol>
  )
}
