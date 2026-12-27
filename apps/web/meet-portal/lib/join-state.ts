/**
 * Where a guest is, from opening the link to leaving the meeting, as a pure
 * reducer: components/meeting-page.tsx feeds it what the backend and the
 * video client say, and renders the screen of the phase.
 *
 *   loading → landing → (joining) → waiting ⟲ (asks again every 5 s)
 *                                  → connecting → waitingRoom → inMeeting → ended
 *   loading → unavailable (not found, workspace only, cancelled, completed)
 *
 * The join answer's `waiting` means there is no session yet: the page asks
 * again until there is one. `joined` hands over the room's tokens; when the
 * meeting has a waiting room the video client keeps the guest in it until
 * someone admits (or denies) them.
 */
import type { JoinResult, JoinedSession, MeetingInfo } from '@/lib/contract'

/** Why the meeting cannot be joined from here at all. */
export type UnavailableReason = 'notFound' | 'workspaceOnly' | 'cancelled' | 'completed' | 'error'

/** Why a join attempt failed, shown on the landing page with the form still there. */
export type JoinError = 'inviteOnly' | 'locked' | 'nameNotAllowed' | 'invalid' | 'rateLimited' | 'unreachable' | 'media' | 'generic'

/** How the guest's time in the meeting ended. `resolving` while the page asks whether they were removed or the meeting ended. */
export type EndReason = 'left' | 'hostEnded' | 'removed' | 'rejected' | 'lost' | 'resolving'

export type WaitReason = 'not_started' | 'host_must_join_first'

export interface Guest {
  name: string
  email: string
}

/** A joined guest: the join answer and who they joined as. */
export interface Session extends JoinedSession {
  guest: Guest
}

export type JoinState =
  | { phase: 'loading' }
  | { phase: 'unavailable'; reason: UnavailableReason }
  | { phase: 'landing'; info: MeetingInfo; error: JoinError | null; submitting: boolean }
  | { phase: 'waiting'; info: MeetingInfo; guest: Guest; reason: WaitReason }
  | { phase: 'connecting'; info: MeetingInfo; session: Session }
  | { phase: 'waitingRoom'; info: MeetingInfo; session: Session }
  | { phase: 'inMeeting'; info: MeetingInfo; session: Session; reconnecting: boolean }
  | { phase: 'ended'; info: MeetingInfo; reason: EndReason }

/** What a video client's `roomLeft` says (RealtimeKit's states; the LiveKit adapter speaks the same). */
export type RoomLeftState = 'left' | 'kicked' | 'ended' | 'rejected' | 'disconnected' | 'failed' | string

export type JoinEvent =
  | { type: 'infoLoaded'; info: MeetingInfo }
  | { type: 'infoFailed'; code: string }
  | { type: 'reloading' }
  | { type: 'joinSubmitted'; guest: Guest }
  | { type: 'joinAnswered'; guest: Guest; result: JoinResult }
  | { type: 'joinFailed'; code: string }
  | { type: 'waitCancelled' }
  | { type: 'roomWaitlisted' }
  | { type: 'roomJoined' }
  | { type: 'roomReconnecting' }
  | { type: 'roomLeft'; state: RoomLeftState }
  | { type: 'mediaFailed' }
  | { type: 'kickResolved'; info: MeetingInfo | null }
  | { type: 'left' }
  | { type: 'rejoin'; info: MeetingInfo | null }

export const initialJoinState: JoinState = { phase: 'loading' }

/** How often a waiting guest asks to join again. */
export const WAIT_RETRY_MS = 5_000

/** The screen for the meeting itself, by its status. */
function landingOrUnavailable(info: MeetingInfo): JoinState {
  if (info.status === 'cancelled') return { phase: 'unavailable', reason: 'cancelled' }
  if (info.status === 'completed') return { phase: 'unavailable', reason: 'completed' }
  return { phase: 'landing', info, error: null, submitting: false }
}

/** An error code that means the meeting is closed to this guest whatever they type. */
function unavailableFor(code: string): UnavailableReason | null {
  switch (code) {
    case 'NOT_FOUND':
      return 'notFound'
    case 'WORKSPACE_ONLY':
      return 'workspaceOnly'
    case 'MEETING_CANCELLED':
      return 'cancelled'
    default:
      return null
  }
}

/** The landing page's message for a failed join. */
export function joinErrorFor(code: string): JoinError {
  switch (code) {
    case 'INVITE_ONLY':
      return 'inviteOnly'
    case 'MEETING_LOCKED':
      return 'locked'
    case 'NAME_NOT_ALLOWED':
      return 'nameNotAllowed'
    case 'VALIDATION_ERROR':
      return 'invalid'
    case 'RATE_LIMITED':
      return 'rateLimited'
    case 'NETWORK':
    case 'BAD_GATEWAY':
      return 'unreachable'
    default:
      return 'generic'
  }
}

/** Whether a failed retry while waiting is worth another try (the backend or the network hiccuped). */
function isTransient(code: string): boolean {
  return code === 'NETWORK' || code === 'BAD_GATEWAY' || code === 'RATE_LIMITED' || code === 'BAD_RESPONSE' || code.startsWith('HTTP_5')
}

function infoOf(state: JoinState): MeetingInfo | null {
  return 'info' in state ? state.info : null
}

function answered(state: JoinState, info: MeetingInfo, guest: Guest, result: JoinResult): JoinState {
  switch (result.status) {
    case 'joined':
      return { phase: 'connecting', info, session: { ...result, guest } }
    case 'waiting':
      return { phase: 'waiting', info, guest, reason: result.reason }
    case 'removed':
      return { phase: 'ended', info, reason: 'removed' }
    case 'ended':
      return state.phase === 'waiting' ? { phase: 'ended', info, reason: 'hostEnded' } : { phase: 'unavailable', reason: 'completed' }
  }
}

function roomLeft(state: JoinState, info: MeetingInfo, leftState: RoomLeftState): JoinState {
  // Not a leave: the connection dropped and the client is getting back in.
  if (leftState === 'disconnected') {
    return state.phase === 'inMeeting' ? { ...state, reconnecting: true } : state
  }
  switch (leftState) {
    case 'rejected':
      return { phase: 'ended', info, reason: 'rejected' }
    case 'ended':
      return { phase: 'ended', info, reason: 'hostEnded' }
    // "Removed" and "ended for everyone" both arrive as kicked: the page reads the meeting again to tell them apart.
    case 'kicked':
      return { phase: 'ended', info, reason: 'resolving' }
    case 'left':
      return { phase: 'ended', info, reason: 'left' }
    default:
      return { phase: 'ended', info, reason: 'lost' }
  }
}

/** What one event does to the page; `info` is the meeting the state holds, if any. */
type Handler<E extends JoinEvent> = (state: JoinState, event: E, info: MeetingInfo | null) => JoinState
type Handlers = { [T in JoinEvent['type']]: Handler<Extract<JoinEvent, { type: T }>> }

function joinFailed(state: JoinState, code: string): JoinState {
  if (state.phase !== 'landing' && state.phase !== 'waiting') return state
  const unavailable = unavailableFor(code)
  if (unavailable) return { phase: 'unavailable', reason: unavailable }
  // A retry that hiccuped: keep waiting, the next one may get through.
  if (state.phase === 'waiting' && isTransient(code)) return state
  return { phase: 'landing', info: state.info, error: joinErrorFor(code), submitting: false }
}

function roomJoined(state: JoinState): JoinState {
  if (state.phase === 'connecting' || state.phase === 'waitingRoom') {
    return { phase: 'inMeeting', info: state.info, session: state.session, reconnecting: false }
  }
  return state.phase === 'inMeeting' ? { ...state, reconnecting: false } : state
}

function kickResolved(state: JoinState, fresh: MeetingInfo | null): JoinState {
  if (state.phase !== 'ended' || state.reason !== 'resolving') return state
  if (!fresh) return { ...state, reason: 'lost' }
  const over = fresh.status === 'completed' || !fresh.hasActiveSession
  return { phase: 'ended', info: fresh, reason: over ? 'hostEnded' : 'removed' }
}

const handlers: Handlers = {
  infoLoaded: (state, event) => (state.phase === 'loading' ? landingOrUnavailable(event.info) : state),
  infoFailed: (state, event) => (state.phase === 'loading' ? { phase: 'unavailable', reason: unavailableFor(event.code) ?? 'error' } : state),
  // "Try again" on a page that couldn't load: back to loading, so the next answer counts.
  reloading: (state) => (state.phase === 'unavailable' ? initialJoinState : state),
  joinSubmitted: (state) => (state.phase === 'landing' ? { ...state, error: null, submitting: true } : state),
  joinAnswered: (state, event, info) => {
    if ((state.phase !== 'landing' && state.phase !== 'waiting') || !info) return state
    return answered(state, info, event.guest, event.result)
  },
  joinFailed: (state, event) => joinFailed(state, event.code),
  waitCancelled: (state) => (state.phase === 'waiting' ? { phase: 'landing', info: state.info, error: null, submitting: false } : state),
  roomWaitlisted: (state) => (state.phase === 'connecting' ? { phase: 'waitingRoom', info: state.info, session: state.session } : state),
  roomJoined: (state) => roomJoined(state),
  roomReconnecting: (state) => (state.phase === 'inMeeting' ? { ...state, reconnecting: true } : state),
  roomLeft: (state, event, info) => (holdsRoom(state) && info ? roomLeft(state, info, event.state) : state),
  mediaFailed: (state) => (state.phase === 'connecting' ? { phase: 'landing', info: state.info, error: 'media', submitting: false } : state),
  kickResolved: (state, event) => kickResolved(state, event.info),
  left: (state, _event, info) => (holdsRoom(state) && info ? { phase: 'ended', info, reason: 'left' } : state),
  rejoin: (state, event) => (state.phase === 'ended' ? landingOrUnavailable(event.info ?? state.info) : state),
}

export function joinReducer(state: JoinState, event: JoinEvent): JoinState {
  const handle = handlers[event.type] as Handler<JoinEvent>
  return handle(state, event, infoOf(state))
}

/** Whether the guest may join again from an end screen (not after the host removed them or the meeting ended). */
export function canRejoin(reason: EndReason): boolean {
  return reason === 'left' || reason === 'lost'
}

/** Whether the page holds a room the guest is in (or waiting to be let into): leaving the page leaves it. */
export function holdsRoom(state: JoinState): state is Extract<JoinState, { session: Session }> {
  return state.phase === 'connecting' || state.phase === 'waitingRoom' || state.phase === 'inMeeting'
}
