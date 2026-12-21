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
})
