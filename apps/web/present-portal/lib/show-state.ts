/**
 * What the audience knows of a show, from the messages on the show socket
 * (ShowEvent): where the presenter is, which polls are open or show results,
 * the vote counts, and whether the show ended.
 */
import { z } from 'zod'
import type { PollResult, ShowEvent, ShowPoll, ShowPollState, ShowPosition } from '@weldsuite/app-api-client/schemas/presentations'

export interface ShowState {
  position: ShowPosition | null
  pollStates: Record<string, ShowPollState>
  results: Record<string, PollResult>
  audience: number | null
  /** The newest deck revision the socket announced; null until one was. */
  deckRevision: number | null
  ended: boolean
}

export const INITIAL_SHOW_STATE: ShowState = { position: null, pollStates: {}, results: {}, audience: null, deckRevision: null, ended: false }

const positionSchema = z.object({ slideId: z.string(), step: z.number() })
const pollStateSchema = z.object({ pollId: z.string(), open: z.boolean(), showResults: z.boolean() })
const resultSchema = z.object({
  pollId: z.string(),
  slideId: z.string(),
  responses: z.number(),
  counts: z.record(z.string(), z.number()),
  average: z.number().optional(),
})

const showEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('position'), position: positionSchema }),
  z.object({ type: z.literal('poll'), state: pollStateSchema }),
  z.object({ type: z.literal('votes'), result: resultSchema }),
  z.object({ type: z.literal('audience'), count: z.number() }),
  z.object({ type: z.literal('deck'), revision: z.number() }),
  z.object({ type: z.literal('ended') }),
])

/** A socket message as an event; null for anything that is not one (the portal ignores what it does not know). */
export function parseShowEvent(data: unknown): ShowEvent | null {
  if (typeof data !== 'string') return null
  let json: unknown
  try {
    json = JSON.parse(data)
  } catch {
    return null
  }
  const parsed = showEventSchema.safeParse(json)
  return parsed.success ? parsed.data : null
}

export function reduceShowEvent(state: ShowState, event: ShowEvent): ShowState {
  switch (event.type) {
    case 'position':
      return { ...state, position: event.position }
    case 'poll':
      return { ...state, pollStates: { ...state.pollStates, [event.state.pollId]: event.state } }
    case 'votes':
      return { ...state, results: { ...state.results, [event.result.pollId]: event.result } }
    case 'audience':
      return { ...state, audience: event.count }
    case 'deck':
      return { ...state, deckRevision: event.revision }
    case 'ended':
      return { ...state, ended: true }
  }
}

export interface VisiblePoll {
  poll: ShowPoll
  state: ShowPollState
}

/**
 * The poll the audience sees: one the presenter opened or whose results are
 * on screen. A poll on the slide being shown comes first; otherwise the
 * newest one in show order. (Opening a poll is the presenter's act, so there
 * is rarely more than one.)
 */
export function visiblePoll(polls: readonly ShowPoll[], pollStates: Readonly<Record<string, ShowPollState>>, slideId: string | null): VisiblePoll | null {
  const live = polls.flatMap((poll) => {
    const state = pollStates[poll.id]
    return state && (state.open || state.showResults) ? [{ poll, state }] : []
  })
  return live.find((p) => p.poll.slideId === slideId) ?? live[live.length - 1] ?? null
}

/** The next reconnect delay in ms: doubling from one second to thirty, with a little jitter so a room of phones does not reconnect in step. */
export function reconnectDelay(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(30_000, 1000 * 2 ** Math.max(0, attempt))
  return Math.round(base * (0.75 + random() * 0.5))
}
