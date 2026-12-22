import { describe, expect, it } from 'vitest'
import { initialState, openedBooking, reducer, type Booking } from '@/lib/flow'
import type { ManageView } from '@/lib/contract'
import { info } from './fixtures'

const base = initialState({ timezone: 'Europe/Amsterdam', today: '2026-12-21' })
const slot = { start: '2026-12-23T09:00:00Z', end: '2026-12-23T09:30:00Z', available: true }
const now = new Date('2026-12-21T09:00:00Z')
const link = { bookingId: 'bk_1', token: 'a'.repeat(20), action: null }
const view = (status: string, startTime = '2026-12-23T09:00:00Z', bookable = true): ManageView => ({
  booking: { id: 'bk_1', status, startTime, endTime: '2026-12-23T09:30:00Z', bookerName: 'Ada', guests: [], timezone: null, meetingUrl: null },
  page: { ...info.page, bookable },
  workspace: { slug: 'acme', name: 'Acme', logoUrl: null },
  host: { name: 'Host' },
})

describe('the booking flow', () => {
  it('goes from a date to times to the details', () => {
    let state = reducer(base, { type: 'select-date', date: '2026-12-23' })
    expect([state.slotsStatus, state.month]).toEqual(['loading', { year: 2026, month: 12 }])
    state = reducer(state, { type: 'slots-loaded', date: '2026-12-23', slots: [slot] })
    expect(state.slotsStatus).toBe('ready')
    state = reducer(state, { type: 'pick-slot', slot })
    expect([state.step, state.slot]).toEqual(['details', slot])
    expect(reducer(state, { type: 'back-to-pick' }).step).toBe('pick')
  })

  it('ignores slots of a date that is no longer the picked one, and greys a day with none free', () => {
    let state = reducer(base, { type: 'select-date', date: '2026-12-23' })
    expect(reducer(state, { type: 'slots-loaded', date: '2026-12-22', slots: [slot] })).toBe(state)
    state = reducer(state, { type: 'slots-loaded', date: '2026-12-23', slots: [{ ...slot, available: false }] })
    expect(state.emptyDays).toEqual({ '2026-12-23': true })
  })

  it('goes back to the times, with a message, when a slot was taken', () => {
    let state = reducer(base, { type: 'select-date', date: '2026-12-23' })
    state = reducer(reducer(state, { type: 'slots-loaded', date: '2026-12-23', slots: [slot] }), { type: 'pick-slot', slot })
    state = reducer(state, { type: 'slot-taken', text: 'taken' })
    expect([state.step, state.slot, state.slotsStatus, state.notice]).toEqual(['pick', null, 'loading', { tone: 'error', text: 'taken' }])
  })

  it('refetches the day when the zone changes', () => {
    const state = reducer(reducer(base, { type: 'select-date', date: '2026-12-23' }), { type: 'set-timezone', timezone: 'Asia/Tokyo', now })
    expect([state.timezone, state.slotsStatus]).toEqual(['Asia/Tokyo', 'loading'])
  })
})

describe('a booking opened from its email', () => {
  it('shows it, or its cancel panel, or the times to move it to', () => {
    expect(openedBooking(base, { kind: 'view', link, view: view('confirmed') }, now).step).toBe('confirmed')
    const cancel = openedBooking(base, { kind: 'view', link: { ...link, action: 'cancel' }, view: view('confirmed') }, now)
    expect([cancel.step, cancel.cancelOpen]).toEqual(['confirmed', true])
    const move = openedBooking(base, { kind: 'view', link: { ...link, action: 'reschedule' }, view: view('confirmed') }, now)
    expect([move.step, move.moving]).toEqual(['pick', true])
  })

  it('says so when it was cancelled, has started, or the link is invalid', () => {
    expect(openedBooking(base, { kind: 'view', link, view: view('cancelled') }, now).step).toBe('cancelled')
    expect(openedBooking(base, { kind: 'view', link, view: view('confirmed', '2026-12-21T08:00:00Z') }, now).step).toBe('started')
    expect(openedBooking(base, { kind: 'invalid' }, now).step).toBe('invalid-link')
  })

  it('opens a reschedule link on a page that takes no more bookings on the confirmation, and does not move it', () => {
    const opened = openedBooking(base, { kind: 'view', link: { ...link, action: 'reschedule' }, view: view('confirmed', undefined, false) }, now)
    expect([opened.step, opened.moving, opened.bookable]).toEqual(['confirmed', false, false])
    expect(reducer(opened, { type: 'start-move' })).toBe(opened)
  })

  it('moves a booking only after the new time is confirmed', () => {
    const opened = openedBooking(base, { kind: 'view', link: { ...link, action: 'reschedule' }, view: view('confirmed') }, now)
    const picked = reducer(opened, { type: 'pick-slot', slot })
    expect([picked.step, picked.pendingMove]).toEqual(['pick', slot])
    const booking = { ...(picked.booking as Booking), start: slot.start, rescheduled: true }
    const moved = reducer(picked, { type: 'moved', booking, text: 'done' })
    expect([moved.step, moved.moving, moved.pendingMove, moved.notice?.tone]).toEqual(['confirmed', false, null, 'success'])
  })

  it('fetches the day again in a new zone, or opens on that zone\'s today when no day is picked', () => {
    const zoned = reducer(base, { type: 'set-timezone', timezone: 'Pacific/Kiritimati', now })
    expect([zoned.timezone, zoned.slotsStatus, zoned.month]).toEqual(['Pacific/Kiritimati', 'idle', { year: 2026, month: 12 }])
    const picked = reducer(reducer(base, { type: 'select-date', date: '2026-12-23' }), { type: 'pick-slot', slot })
    const moved = reducer({ ...picked, step: 'pick' }, { type: 'set-timezone', timezone: 'America/New_York', now })
    expect([moved.slotsStatus, moved.slot, moved.slots, moved.month]).toEqual(['loading', null, [], { year: 2026, month: 12 }])
  })

  it('keeps the small settings and the panels', () => {
    expect(reducer(base, { type: 'set-use24h', use24h: false }).use24h).toBe(false)
    expect(reducer(base, { type: 'show-month', month: { year: 2027, month: 1 } }).month).toEqual({ year: 2027, month: 1 })
    expect(reducer(base, { type: 'refresh-slots' }).slotsStatus).toBe('idle')
    const day = reducer(base, { type: 'select-date', date: '2026-12-23' })
    expect(reducer({ ...day, slotsStatus: 'ready' }, { type: 'refresh-slots' }).slotsStatus).toBe('loading')
    expect(reducer(base, { type: 'open-cancel' }).cancelOpen).toBe(true)
    expect(reducer({ ...base, cancelOpen: true }, { type: 'close-cancel' }).cancelOpen).toBe(false)
    expect(reducer(base, { type: 'busy', busy: 'moving' }).busy).toBe('moving')
    const notice = { tone: 'error' as const, text: 'no' }
    expect(reducer(base, { type: 'notice', notice }).notice).toEqual(notice)
  })

  it('reports slots that failed to load, only for the picked day', () => {
    const day = reducer(base, { type: 'select-date', date: '2026-12-23' })
    expect(reducer(day, { type: 'slots-failed', date: '2026-12-22', text: 'x' })).toBe(day)
    const failed = reducer(day, { type: 'slots-failed', date: '2026-12-23', text: 'down' })
    expect([failed.slotsStatus, failed.notice]).toEqual(['failed', { tone: 'error', text: 'down' }])
  })

  it('stops a move, drops a picked new time, and ends on cancelled or another step', () => {
    const opened = openedBooking(base, { kind: 'view', link: { ...link, action: 'reschedule' }, view: view('confirmed') }, now)
    const picked = reducer(opened, { type: 'pick-slot', slot })
    expect(reducer(picked, { type: 'clear-pending-move' }).pendingMove).toBeNull()
    const kept = reducer(picked, { type: 'stop-move' })
    expect([kept.step, kept.moving, kept.pendingMove]).toEqual(['confirmed', false, null])
    const started = reducer(picked, { type: 'show', step: 'started' })
    expect([started.step, started.moving, started.pendingMove]).toEqual(['started', false, null])
    const cancelled = reducer({ ...opened, cancelOpen: true, busy: 'cancelling' }, { type: 'cancelled', notice: null })
    expect([cancelled.step, cancelled.cancelOpen, cancelled.busy]).toEqual(['cancelled', false, null])
  })

  it('starts a move from the confirmation, and books into the confirmation', () => {
    const confirmed = openedBooking(base, { kind: 'view', link, view: view('confirmed') }, now)
    const moving = reducer({ ...confirmed, cancelOpen: true }, { type: 'start-move' })
    expect([moving.step, moving.moving, moving.cancelOpen]).toEqual(['pick', true, false])
    const details = { name: 'Ada', email: 'ada@example.org', answers: [], notes: '', guests: [] }
    const booked = reducer(reducer(base, { type: 'pick-slot', slot }), { type: 'booked', booking: confirmed.booking as Booking, details })
    expect([booked.step, booked.details, booked.busy]).toEqual(['confirmed', details, null])
  })
})
