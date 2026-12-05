/**
 * The options of an embed code (`/embed/<token>?autoplay=1&loop=1&delay=8`):
 * autoplay, loop, and the seconds each slide stays when it plays on its own.
 * The same options are accepted on the published page.
 */

export interface PlayOptions {
  autoplay: boolean
  loop: boolean
  /** Seconds per slide. */
  delay: number
}

export const DEFAULT_DELAY = 5
export const MIN_DELAY = 1
export const MAX_DELAY = 120

export type PlaySearch = { autoplay?: boolean; loop?: boolean; delay?: number }

function flag(value: unknown): boolean | undefined {
  if (value === true || value === 1) return true
  if (typeof value !== 'string') return undefined
  const v = value.trim().toLowerCase()
  if (v === '' || v === '1' || v === 'true' || v === 'yes' || v === 'on') return true
  if (v === '0' || v === 'false' || v === 'no' || v === 'off') return false
  return undefined
}

function seconds(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN
  return Number.isFinite(n) ? Math.min(MAX_DELAY, Math.max(MIN_DELAY, n)) : undefined
}

/** Router `validateSearch`: keeps the three options when they make sense and drops everything else. */
export function parsePlaySearch(search: Record<string, unknown>): PlaySearch {
  const out: PlaySearch = {}
  const autoplay = flag(search.autoplay)
  const loop = flag(search.loop)
  const delay = seconds(search.delay)
  if (autoplay !== undefined) out.autoplay = autoplay
  if (loop !== undefined) out.loop = loop
  if (delay !== undefined) out.delay = delay
  return out
}

export function playOptions(search: PlaySearch): PlayOptions {
  return { autoplay: search.autoplay ?? false, loop: search.loop ?? false, delay: search.delay ?? DEFAULT_DELAY }
}
