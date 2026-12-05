/**
 * Moving through a published deck: by arrow keys, swipe or the clock.
 */

/** The slide after a step of `delta` (1 or -1); at an end it stops, or wraps when the deck loops. */
export function stepIndex(index: number, total: number, delta: number, loop: boolean): number {
  if (total <= 0) return 0
  const next = index + delta
  if (next >= 0 && next < total) return next
  if (!loop) return Math.max(0, Math.min(total - 1, next))
  return (next + total) % total
}

/** Whether the autoplay clock has anything left to do: not on the last slide of a deck that does not loop. */
export function canAdvance(index: number, total: number, loop: boolean): boolean {
  return total > 1 && (loop || index < total - 1)
}

export interface SwipeInput {
  dx: number
  dy: number
  /** Milliseconds from touch start to end. */
  ms: number
}

/** A swipe is mostly horizontal, long enough and quick enough; left moves forward. Null for anything else (a scroll, a tap). */
export function swipeDelta({ dx, dy, ms }: SwipeInput, minDistance = 48, maxMs = 800): 1 | -1 | null {
  if (Math.abs(dx) < minDistance || Math.abs(dx) < Math.abs(dy) * 1.5 || ms > maxMs) return null
  return dx < 0 ? 1 : -1
}

/** The slide a key press moves to, or null when the key is not for navigation. `rtl` flips the arrows. */
export function keyIndex(key: string, index: number, total: number, loop: boolean, rtl = false): number | null {
  const forward = rtl ? 'ArrowLeft' : 'ArrowRight'
  const back = rtl ? 'ArrowRight' : 'ArrowLeft'
  switch (key) {
    case forward:
    case 'ArrowDown':
    case 'PageDown':
      return stepIndex(index, total, 1, loop)
    case back:
    case 'ArrowUp':
    case 'PageUp':
      return stepIndex(index, total, -1, loop)
    case 'Home':
      return 0
    case 'End':
      return Math.max(0, total - 1)
    default:
      return null
  }
}
