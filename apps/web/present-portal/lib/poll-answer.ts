/**
 * What the poll forms do with their state, apart from React: which options a
 * choice allows, the answer that goes to the server, and moving an option in
 * a ranking.
 */
import { pollAnswerSchema, type PollAnswer, type ShowPoll } from '@weldsuite/app-api-client/schemas/presentations'

/** A rating poll without a scale of its own is 1 to 5. */
export const DEFAULT_SCALE = { min: 1, max: 5 }
/** Up to this many scores are shown as buttons; a longer scale is a slider. */
export const MAX_SCORE_BUTTONS = 11

export type PollDraft =
  | { kind: 'single'; option: string | null }
  | { kind: 'multiple'; options: string[] }
  | { kind: 'rating'; score: number | null }
  | { kind: 'ranking'; order: string[] }

/** The ranking with every option exactly once: unknown ids dropped, missing ones last. */
export function completeOrder(poll: Pick<ShowPoll, 'options'>, order: readonly string[]): string[] {
  const ids = poll.options.map((o) => o.id)
  const known = new Set(ids)
  const seen = new Set<string>()
  const out: string[] = []
  for (const id of order) {
    if (known.has(id) && !seen.has(id)) {
      seen.add(id)
      out.push(id)
    }
  }
  return [...out, ...ids.filter((id) => !seen.has(id))]
}

export function emptyDraft(poll: ShowPoll): PollDraft {
  switch (poll.kind) {
    case 'single':
      return { kind: 'single', option: null }
    case 'multiple':
      return { kind: 'multiple', options: [] }
    case 'rating':
      return { kind: 'rating', score: null }
    case 'ranking':
      return { kind: 'ranking', order: poll.options.map((o) => o.id) }
  }
}

/** A draft that holds the answer a person already sent, to change it. */
export function draftFromAnswer(poll: ShowPoll, answer: PollAnswer): PollDraft {
  const ids = new Set(poll.options.map((o) => o.id))
  if (poll.kind === 'single' && 'option' in answer && ids.has(answer.option)) return { kind: 'single', option: answer.option }
  if (poll.kind === 'multiple' && 'options' in answer) return { kind: 'multiple', options: answer.options.filter((id) => ids.has(id)) }
  if (poll.kind === 'rating' && 'score' in answer) return { kind: 'rating', score: answer.score }
  if (poll.kind === 'ranking' && 'ranking' in answer) return { kind: 'ranking', order: completeOrder(poll, answer.ranking) }
  return emptyDraft(poll)
}

/** How many options a multiple-choice poll lets a person choose. */
export function choiceLimit(poll: Pick<ShowPoll, 'maxChoices' | 'options'>): number {
  const count = poll.options.length
  return poll.maxChoices ? Math.min(poll.maxChoices, count) : count
}

/** Chooses or unchooses an option; at the limit a further option is refused (`limited`), never swapped in silently. */
export function toggleChoice(selected: readonly string[], optionId: string, limit: number): { selected: string[]; limited: boolean } {
  if (selected.includes(optionId)) return { selected: selected.filter((id) => id !== optionId), limited: false }
  if (selected.length >= limit) return { selected: [...selected], limited: true }
  return { selected: [...selected, optionId], limited: false }
}

/** The scores a rating poll offers, lowest first. */
export function scoreRange(poll: Pick<ShowPoll, 'scale'>): number[] {
  const { min, max } = poll.scale ?? DEFAULT_SCALE
  const low = Math.min(min, max)
  const high = Math.max(min, max)
  const out: number[] = []
  for (let score = low; score <= high && out.length < 201; score++) out.push(score)
  return out
}

/** Moves an item to a new place; out-of-range places are clamped. The input is left alone. */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= items.length) return [...items]
  const target = Math.max(0, Math.min(items.length - 1, to))
  const next = [...items]
  const [item] = next.splice(from, 1)
  next.splice(target, 0, item as T)
  return next
}

/** The answer a draft stands for, or null while it is incomplete or does not fit the poll. */
export function buildAnswer(poll: ShowPoll, draft: PollDraft): PollAnswer | null {
  const ids = new Set(poll.options.map((o) => o.id))
  let candidate: unknown = null
  switch (draft.kind) {
    case 'single':
      if (poll.kind === 'single' && draft.option && ids.has(draft.option)) candidate = { option: draft.option }
      break
    case 'multiple':
      if (
        poll.kind === 'multiple' &&
        draft.options.length > 0 &&
        draft.options.length <= choiceLimit(poll) &&
        draft.options.every((id) => ids.has(id)) &&
        new Set(draft.options).size === draft.options.length
      ) {
        candidate = { options: draft.options }
      }
      break
    case 'rating':
      if (poll.kind === 'rating' && draft.score !== null && scoreRange(poll).includes(draft.score)) candidate = { score: draft.score }
      break
    case 'ranking':
      if (poll.kind === 'ranking') candidate = { ranking: completeOrder(poll, draft.order) }
      break
  }
  const parsed = pollAnswerSchema.safeParse(candidate)
  return parsed.success ? parsed.data : null
}

/** Names are only sent when the poll allows them and the person typed one. */
export function voteName(poll: Pick<ShowPoll, 'names'>, typed: string): string | undefined {
  if (poll.names !== 'optional') return undefined
  const name = typed.trim().slice(0, 100)
  return name || undefined
}

/**
 * Where a dragged ranking item would land: the slot before the first other
 * item whose midpoint lies below the pointer, or the end. `midpoints` are the
 * items' vertical midpoints in list order (the dragged item's included, so the
 * slots line up with the list); the dragged item itself is skipped.
 */
export function dropSlot(midpoints: readonly number[], pointerY: number, dragged: number): number {
  for (let i = 0; i < midpoints.length; i++) {
    if (i !== dragged && (midpoints[i] as number) > pointerY) return i
  }
  return midpoints.length
}

/** The index the dragged item ends at when dropped in `slot` (a slot after its own place shifts down by one). */
export function slotToIndex(from: number, slot: number): number {
  return slot > from ? slot - 1 : slot
}
