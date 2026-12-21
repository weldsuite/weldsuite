/**
 * The booking page's state machine: pick a time, give details, see the
 * confirmation; or, from a link in an email, see a booking, cancel it or move
 * it. A pure reducer; the hook in lib/use-booking-flow.ts runs the calls and
 * dispatches what they answered.
 */
import { monthOf, type Month } from '@/lib/calendar-days'
import type { EmailDelivery, ManageView, Slot } from '@/lib/contract'
import type { DetailsValues } from '@/lib/details-form'
import type { ManageLink } from '@/lib/manage-link'
import { dateInZone } from '@/lib/zone'

export type Step = 'pick' | 'details' | 'confirmed' | 'cancelled' | 'started' | 'invalid-link'

/** A booking as the page holds it, once made or opened from its link. */
export interface Booking {
  id: string
  /** The manage token, kept in memory only; null when the backend sent none. */
  token: string | null
  start: string
  end: string
  name: string
  /** Unknown for a booking opened from a link (the backend does not send it back). */
  email: string | null
  guests: string[]
  meetingUrl: string | null
  /** How the confirmation email went; null for a booking opened from a link. */
  emailDelivery: EmailDelivery | null
  /** The time was moved in this visit. */
  rescheduled: boolean
}

export interface Notice {
  tone: 'error' | 'success'
  text: string
}

export type Busy = 'submitting' | 'cancelling' | 'moving' | null

export interface FlowState {
  step: Step
  /** The booker's IANA time zone: the times are shown in it. */
  timezone: string
  use24h: boolean
  month: Month
  /** The booker-zone date picked; its slots are `slots`. */
  date: string | null
  slots: Slot[]
  slotsStatus: 'idle' | 'loading' | 'ready' | 'failed'
  /** Dates whose slots all turned out taken. */
  emptyDays: Record<string, true>
  /** The time picked for a new booking. */
  slot: Slot | null
  booking: Booking | null
  /** Picking a new time for `booking`. */
  moving: boolean
  /** The new time waiting for the booker's confirmation. */
  pendingMove: Slot | null
  /** The "cancel this meeting?" panel is open. */
  cancelOpen: boolean
  busy: Busy
  notice: Notice | null
  /** What was typed in the details form, kept when the booker goes back to the times. */
  details: DetailsValues | null
}

export type FlowAction =
  | { type: 'set-timezone'; timezone: string; now: Date }
  | { type: 'set-use24h'; use24h: boolean }
  | { type: 'show-month'; month: Month }
  | { type: 'select-date'; date: string }
  | { type: 'refresh-slots' }
  | { type: 'slots-loaded'; date: string; slots: Slot[] }
  | { type: 'slots-failed'; date: string; text: string }
  | { type: 'pick-slot'; slot: Slot }
  | { type: 'back-to-pick' }
  | { type: 'busy'; busy: Busy }
  | { type: 'booked'; booking: Booking; details: DetailsValues }
  | { type: 'start-move' }
  | { type: 'stop-move' }
  | { type: 'clear-pending-move' }
  | { type: 'moved'; booking: Booking; text: string }
  | { type: 'open-cancel' }
  | { type: 'close-cancel' }
  | { type: 'cancelled'; notice: Notice | null }
  | { type: 'show'; step: 'started' | 'invalid-link' | 'confirmed' }
  | { type: 'notice'; notice: Notice | null }
  | { type: 'slot-taken'; text: string }

export interface InitialInput {
  timezone: string
  /** The booker's today (`YYYY-MM-DD`), which the grid opens on. */
  today: string
  use24h?: boolean
}

export function initialState({ timezone, today, use24h = true }: InitialInput): FlowState {
  return {
    step: 'pick',
    timezone,
    use24h,
    month: monthOf(today),
    date: null,
    slots: [],
    slotsStatus: 'idle',
    emptyDays: {},
    slot: null,
    booking: null,
    moving: false,
    pendingMove: null,
    cancelOpen: false,
    busy: null,
    notice: null,
    details: null,
  }
}

/** What the page was opened with: a manage link that worked, or one that did not. */
export type ManageStart = { kind: 'view'; link: ManageLink; view: ManageView } | { kind: 'invalid' }

/** A booking opened from its link, as the page holds it. */
export function bookingFromView(link: ManageLink, view: ManageView): Booking {
  return {
    id: view.booking.id,
    token: link.token,
    start: view.booking.startTime,
    end: view.booking.endTime,
    name: view.booking.bookerName,
    email: null,
    guests: view.booking.guests,
    meetingUrl: view.booking.meetingUrl,
    emailDelivery: null,
    rescheduled: false,
  }
}

/** The state for a page opened from a booking's email: the booking is shown, or its time is being moved. */
export function openedBooking(base: FlowState, start: ManageStart, now: Date): FlowState {
  if (start.kind === 'invalid') return { ...base, step: 'invalid-link' }
  const booking = bookingFromView(start.link, start.view)
  if (start.view.booking.status === 'cancelled') return { ...base, booking, step: 'cancelled' }
  if (new Date(booking.start).getTime() <= now.getTime()) return { ...base, booking, step: 'started' }
  const moving = start.link.action === 'reschedule'
  return { ...base, booking, step: moving ? 'pick' : 'confirmed', moving, cancelOpen: start.link.action === 'cancel' }
}

export function reducer(state: FlowState, action: FlowAction): FlowState {
  switch (action.type) {
    case 'set-timezone':
      return {
        ...state,
        timezone: action.timezone,
        // The day's slots are cut from the booker's day: fetch them again.
        slots: [],
        slotsStatus: state.date ? 'loading' : 'idle',
        emptyDays: {},
        slot: null,
        pendingMove: null,
        month: state.date ? state.month : monthOf(dateInZone(action.now, action.timezone)),
      }
    case 'set-use24h':
      return { ...state, use24h: action.use24h }
    case 'show-month':
      return { ...state, month: action.month }
    case 'select-date':
      return {
        ...state,
        date: action.date,
        month: monthOf(action.date),
        slots: [],
        slotsStatus: 'loading',
        slot: null,
        pendingMove: null,
        notice: null,
      }
    case 'refresh-slots':
      return { ...state, slotsStatus: state.date ? 'loading' : 'idle' }
    case 'slots-loaded': {
      if (action.date !== state.date) return state
      const open = action.slots.some((slot) => slot.available)
      return {
        ...state,
        slots: action.slots,
        slotsStatus: 'ready',
        emptyDays: open || !state.date ? state.emptyDays : { ...state.emptyDays, [state.date]: true },
      }
    }
    case 'slots-failed':
      if (action.date !== state.date) return state
      return { ...state, slots: [], slotsStatus: 'failed', notice: { tone: 'error', text: action.text } }
    case 'pick-slot':
      return state.moving
        ? { ...state, pendingMove: action.slot }
        : { ...state, slot: action.slot, step: 'details', notice: null }
    case 'back-to-pick':
      return { ...state, step: 'pick', slot: null, notice: null }
    case 'busy':
      return { ...state, busy: action.busy }
    case 'booked':
      return {
        ...state,
        step: 'confirmed',
        booking: action.booking,
        details: action.details,
        moving: false,
        pendingMove: null,
        cancelOpen: false,
        busy: null,
        notice: null,
      }
    case 'start-move':
      return { ...state, step: 'pick', moving: true, slot: null, pendingMove: null, cancelOpen: false, notice: null }
    case 'stop-move':
      return { ...state, step: 'confirmed', moving: false, pendingMove: null, notice: null }
    case 'clear-pending-move':
      return { ...state, pendingMove: null }
    case 'moved':
      return {
        ...state,
        step: 'confirmed',
        booking: action.booking,
        moving: false,
        pendingMove: null,
        busy: null,
        notice: { tone: 'success', text: action.text },
      }
    case 'open-cancel':
      return { ...state, cancelOpen: true }
    case 'close-cancel':
      return { ...state, cancelOpen: false }
    case 'cancelled':
      return { ...state, step: 'cancelled', cancelOpen: false, moving: false, busy: null, notice: action.notice }
    case 'show':
      return { ...state, step: action.step, busy: null, moving: false, pendingMove: null, cancelOpen: false }
    case 'notice':
      return { ...state, notice: action.notice }
    case 'slot-taken':
      return {
        ...state,
        step: 'pick',
        slot: null,
        pendingMove: null,
        busy: null,
        slotsStatus: state.date ? 'loading' : 'idle',
        notice: { tone: 'error', text: action.text },
      }
  }
}
