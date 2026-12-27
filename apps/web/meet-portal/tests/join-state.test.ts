import { describe, expect, it } from 'vitest'
import { canRejoin, holdsRoom, initialJoinState, joinReducer, type JoinEvent, type JoinState } from '@/lib/join-state'
import { guest, info, joined } from './fixtures'

function run(...events: JoinEvent[]): JoinState {
  return events.reduce(joinReducer, initialJoinState)
}

const landing: JoinEvent = { type: 'infoLoaded', info }
const submit: JoinEvent = { type: 'joinSubmitted', guest }

describe('loading the meeting', () => {
  it('opens the landing page for a meeting that can be joined', () => {
    expect(run(landing)).toEqual({ phase: 'landing', info, error: null, submitting: false })
    expect(run({ type: 'infoLoaded', info: { ...info, status: 'active' } }).phase).toBe('landing')
  })

  it('says why a cancelled or finished meeting cannot be joined', () => {
    expect(run({ type: 'infoLoaded', info: { ...info, status: 'cancelled' } })).toEqual({ phase: 'unavailable', reason: 'cancelled' })
    expect(run({ type: 'infoLoaded', info: { ...info, status: 'completed' } })).toEqual({ phase: 'unavailable', reason: 'completed' })
  })

  it('tells a dead link and a members-only meeting from a failed load', () => {
    expect(run({ type: 'infoFailed', code: 'NOT_FOUND' })).toEqual({ phase: 'unavailable', reason: 'notFound' })
    expect(run({ type: 'infoFailed', code: 'WORKSPACE_ONLY' })).toEqual({ phase: 'unavailable', reason: 'workspaceOnly' })
    expect(run({ type: 'infoFailed', code: 'NETWORK' })).toEqual({ phase: 'unavailable', reason: 'error' })
  })

  it('loads again after a failed load, and takes the new answer', () => {
    expect(run({ type: 'infoFailed', code: 'NETWORK' }, { type: 'reloading' })).toEqual(initialJoinState)
    expect(run({ type: 'infoFailed', code: 'NETWORK' }, { type: 'reloading' }, landing).phase).toBe('landing')
    expect(run(landing, { type: 'reloading' }).phase).toBe('landing')
  })
})

describe('joining', () => {
  it('connects with the session when the answer is joined', () => {
    const state = run(landing, submit, { type: 'joinAnswered', guest, result: joined })
    expect(state).toMatchObject({ phase: 'connecting', session: { ...joined, guest } })
    expect(holdsRoom(state)).toBe(true)
  })

  it('waits while there is no session, and keeps waiting through a hiccup', () => {
    const waiting = run(landing, submit, { type: 'joinAnswered', guest, result: { status: 'waiting', reason: 'host_must_join_first' } })
    expect(waiting).toMatchObject({ phase: 'waiting', reason: 'host_must_join_first', guest })
    expect(joinReducer(waiting, { type: 'joinFailed', code: 'NETWORK' })).toBe(waiting)
    expect(joinReducer(waiting, { type: 'joinFailed', code: 'HTTP_503' })).toBe(waiting)
    expect(joinReducer(waiting, { type: 'joinAnswered', guest, result: joined }).phase).toBe('connecting')
  })

  it('goes back to the form when the guest stops waiting', () => {
    const waiting = run(landing, submit, { type: 'joinAnswered', guest, result: { status: 'waiting', reason: 'not_started' } })
    expect(joinReducer(waiting, { type: 'waitCancelled' })).toEqual({ phase: 'landing', info, error: null, submitting: false })
  })

  it('ends a wait when the meeting ends or the guest was removed', () => {
    const waiting = run(landing, submit, { type: 'joinAnswered', guest, result: { status: 'waiting', reason: 'not_started' } })
    expect(joinReducer(waiting, { type: 'joinAnswered', guest, result: { status: 'ended' } })).toMatchObject({ phase: 'ended', reason: 'hostEnded' })
    expect(joinReducer(waiting, { type: 'joinAnswered', guest, result: { status: 'removed' } })).toMatchObject({ phase: 'ended', reason: 'removed' })
  })

  it('shows a refused join on the form, and a closed meeting as unavailable', () => {
    expect(run(landing, submit, { type: 'joinFailed', code: 'INVITE_ONLY' })).toEqual({ phase: 'landing', info, error: 'inviteOnly', submitting: false })
    expect(run(landing, submit, { type: 'joinFailed', code: 'MEETING_LOCKED' })).toMatchObject({ error: 'locked' })
    expect(run(landing, submit, { type: 'joinFailed', code: 'NAME_NOT_ALLOWED' })).toMatchObject({ phase: 'landing', error: 'nameNotAllowed' })
    expect(run(landing, submit, { type: 'joinFailed', code: 'RATE_LIMITED' })).toMatchObject({ error: 'rateLimited' })
    expect(run(landing, submit, { type: 'joinFailed', code: 'VALIDATION_ERROR' })).toMatchObject({ error: 'invalid' })
    expect(run(landing, submit, { type: 'joinFailed', code: 'BAD_GATEWAY' })).toMatchObject({ error: 'unreachable' })
    expect(run(landing, submit, { type: 'joinFailed', code: 'HTTP_500' })).toMatchObject({ error: 'generic' })
    expect(run(landing, submit, { type: 'joinFailed', code: 'MEETING_CANCELLED' })).toEqual({ phase: 'unavailable', reason: 'cancelled' })
    expect(run(landing, submit, { type: 'joinAnswered', guest, result: { status: 'ended' } })).toEqual({ phase: 'unavailable', reason: 'completed' })
  })
})

describe('in the room', () => {
  const connecting = run(landing, submit, { type: 'joinAnswered', guest, result: joined })

  it('passes through the waiting room until the guest is let in', () => {
    const waitingRoom = joinReducer(connecting, { type: 'roomWaitlisted' })
    expect(waitingRoom.phase).toBe('waitingRoom')
    expect(joinReducer(waitingRoom, { type: 'roomJoined' })).toMatchObject({ phase: 'inMeeting', reconnecting: false })
    expect(joinReducer(waitingRoom, { type: 'roomLeft', state: 'rejected' })).toMatchObject({ phase: 'ended', reason: 'rejected' })
  })

  it('keeps the same session from connecting to the room, so the video client is made once', () => {
    const waitingRoom = joinReducer(connecting, { type: 'roomWaitlisted' })
    const inMeeting = joinReducer(waitingRoom, { type: 'roomJoined' })
    const reconnecting = joinReducer(inMeeting, { type: 'roomLeft', state: 'disconnected' })
    if (!holdsRoom(connecting) || !holdsRoom(inMeeting) || !holdsRoom(reconnecting)) throw new Error('not in the room')
    expect(inMeeting.session).toBe(connecting.session)
    expect(reconnecting.session).toBe(connecting.session)
  })

  it('shows a dropped connection as reconnecting, not as an end', () => {
    const inMeeting = joinReducer(connecting, { type: 'roomJoined' })
    const dropped = joinReducer(inMeeting, { type: 'roomLeft', state: 'disconnected' })
    expect(dropped).toMatchObject({ phase: 'inMeeting', reconnecting: true })
    expect(joinReducer(dropped, { type: 'roomJoined' })).toMatchObject({ phase: 'inMeeting', reconnecting: false })
  })

  it('names how the guest left the room', () => {
    const inMeeting = joinReducer(connecting, { type: 'roomJoined' })
    expect(joinReducer(inMeeting, { type: 'roomLeft', state: 'ended' })).toMatchObject({ reason: 'hostEnded' })
    expect(joinReducer(inMeeting, { type: 'roomLeft', state: 'failed' })).toMatchObject({ reason: 'lost' })
    expect(joinReducer(inMeeting, { type: 'roomLeft', state: 'left' })).toMatchObject({ phase: 'ended', reason: 'left' })
    expect(joinReducer(inMeeting, { type: 'left' })).toMatchObject({ phase: 'ended', reason: 'left' })
  })

  it('tells a removal from the end of the meeting after a kick', () => {
    const kicked = joinReducer(joinReducer(connecting, { type: 'roomJoined' }), { type: 'roomLeft', state: 'kicked' })
    expect(kicked).toMatchObject({ phase: 'ended', reason: 'resolving' })
    expect(joinReducer(kicked, { type: 'kickResolved', info })).toMatchObject({ reason: 'removed' })
    expect(joinReducer(kicked, { type: 'kickResolved', info: { ...info, hasActiveSession: false } })).toMatchObject({ reason: 'hostEnded' })
    expect(joinReducer(kicked, { type: 'kickResolved', info: null })).toMatchObject({ reason: 'lost' })
  })

  it('goes back to the form when the video client fails', () => {
    expect(joinReducer(connecting, { type: 'mediaFailed' })).toEqual({ phase: 'landing', info, error: 'media', submitting: false })
  })

  it('ignores room events that come late', () => {
    const left = joinReducer(joinReducer(connecting, { type: 'roomJoined' }), { type: 'left' })
    expect(joinReducer(left, { type: 'roomJoined' })).toBe(left)
    expect(joinReducer(left, { type: 'roomLeft', state: 'kicked' })).toBe(left)
  })
})

describe('after the meeting', () => {
  it('offers to rejoin only after leaving or losing the connection', () => {
    expect(canRejoin('left')).toBe(true)
    expect(canRejoin('lost')).toBe(true)
    expect(canRejoin('removed')).toBe(false)
    expect(canRejoin('hostEnded')).toBe(false)
    expect(canRejoin('rejected')).toBe(false)
  })

  it('rejoins on the landing page, or says the meeting is over', () => {
    const left = run(landing, submit, { type: 'joinAnswered', guest, result: joined }, { type: 'roomJoined' }, { type: 'left' })
    expect(joinReducer(left, { type: 'rejoin', info })).toEqual({ phase: 'landing', info, error: null, submitting: false })
    expect(joinReducer(left, { type: 'rejoin', info: { ...info, status: 'completed' } })).toEqual({ phase: 'unavailable', reason: 'completed' })
  })
})
