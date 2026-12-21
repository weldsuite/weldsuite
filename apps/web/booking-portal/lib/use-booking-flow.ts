import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react'
import { firstOpenDay, isDayOpen, type BookingRules } from '@/lib/calendar-days'
import type { PageInfo, Slot } from '@/lib/contract'
import { cancelBooking, createBooking, getSlots, rescheduleBooking } from '@/lib/client/api'
import { answersById, type DetailsValues } from '@/lib/details-form'
import { errorMessage } from '@/lib/errors'
import { initialState, openedBooking, reducer, type Booking, type FlowState, type ManageStart } from '@/lib/flow'
import type { PortalStrings } from '@/lib/i18n'
import { browserTimeZone, dateInZone, isValidTimeZone, pageDatesForBookerDay, slotsOfBookerDay } from '@/lib/zone'

export interface BookingFlowInput {
  workspace: string
  info: PageInfo
  /** Set when the page was opened from a link in a booking's email. */
  manage: ManageStart | null
  t: PortalStrings
  /** The portal's language, sent so the emails are written in it. */
  locale: string
}

export interface BookingFlow {
  state: FlowState
  rules: BookingRules
  /** When the page opened: "today" and the minimum notice are counted from it. */
  now: Date
  pickDate: (date: string) => void
  pickSlot: (slot: Slot) => void
  setTimezone: (timezone: string) => void
  setUse24h: (use24h: boolean) => void
  showMonth: (month: FlowState['month']) => void
  backToPick: () => void
  submitDetails: (values: DetailsValues) => Promise<void>
  startMove: () => void
  stopMove: () => void
  clearPendingMove: () => void
  confirmMove: () => Promise<void>
  openCancel: () => void
  closeCancel: () => void
  confirmCancel: (reason: string) => Promise<void>
}

/** The zone the times start in: the browser's, else the page's. */
function startZone(pageZone: string): string {
  const zone = browserTimeZone()
  return zone ?? (isValidTimeZone(pageZone) ? pageZone : 'UTC')
}

export function useBookingFlow({ workspace, info, manage, t, locale }: BookingFlowInput): BookingFlow {
  const page = info.page
  const slug = page.slug
  const nowRef = useRef<Date | null>(null)
  nowRef.current ??= new Date()
  const now = nowRef.current

  const rules = useMemo<BookingRules>(
    () => ({
      timezone: page.timezone,
      availability: page.availability,
      dateOverrides: page.dateOverrides,
      duration: page.duration,
      minNotice: page.minNotice,
      maxAdvance: page.maxAdvance,
    }),
    [page],
  )

  const [state, dispatch] = useReducer(reducer, undefined, () => {
    const timezone = startZone(page.timezone)
    const base = initialState({ timezone, today: dateInZone(now, timezone) })
    return manage ? openedBooking(base, manage, now) : base
  })

  // The first day to show: the booking's own day while it is being moved, else the first with room.
  const firstDay = useCallback(
    (booking: Booking | null, zone: string): string | null => {
      const today = dateInZone(now, zone)
      if (booking) {
        const own = dateInZone(new Date(booking.start), zone)
        if (own >= today && isDayOpen(own, rules, zone, now)) return own
      }
      return firstOpenDay(today, rules, zone, now)
    },
    [now, rules],
  )

  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    if (state.step !== 'pick') return
    const day = firstDay(state.moving ? state.booking : null, state.timezone)
    if (day) dispatch({ type: 'select-date', date: day })
  }, [firstDay, state.booking, state.moving, state.step, state.timezone])

  // The slots of the picked day. The server answers per day of the page's zone; the booker's day can span two.
  const loading = state.slotsStatus === 'loading'
  const bookingId = state.moving ? (state.booking?.id ?? null) : null
  const bookingToken = state.moving ? (state.booking?.token ?? null) : null
  useEffect(() => {
    if (!loading || !state.date) return
    const date = state.date
    const zone = state.timezone
    const moving = bookingId && bookingToken ? { bookingId, token: bookingToken } : undefined
    let cancelled = false
    void Promise.all(pageDatesForBookerDay(date, zone, page.timezone).map((day) => getSlots(workspace, slug, day, moving))).then((results) => {
      if (cancelled) return
      const failed = results.find((result) => !result.ok)
      if (failed && !failed.ok) {
        dispatch({ type: 'slots-failed', date, text: errorMessage(t, failed.code) })
        return
      }
      const all = results.flatMap((result) => (result.ok ? result.data : []))
      dispatch({ type: 'slots-loaded', date, slots: slotsOfBookerDay(all, date, zone) })
    })
    return () => {
      cancelled = true
    }
  }, [loading, state.date, state.timezone, bookingId, bookingToken, workspace, slug, page.timezone, t])

  const pickDate = useCallback((date: string) => dispatch({ type: 'select-date', date }), [])
  const pickSlot = useCallback((slot: Slot) => dispatch({ type: 'pick-slot', slot }), [])
  const setTimezone = useCallback(
    (timezone: string) => {
      if (isValidTimeZone(timezone)) dispatch({ type: 'set-timezone', timezone, now })
    },
    [now],
  )
  const setUse24h = useCallback((use24h: boolean) => dispatch({ type: 'set-use24h', use24h }), [])
  const showMonth = useCallback((month: FlowState['month']) => dispatch({ type: 'show-month', month }), [])
  const backToPick = useCallback(() => dispatch({ type: 'back-to-pick' }), [])

  /** What a failed call does to the page. Returns after dispatching. */
  const fail = useCallback(
    (code: string) => {
      switch (code) {
        case 'SLOT_TAKEN':
          dispatch({ type: 'slot-taken', text: t.notices.slotTakenRefreshed })
          return
        case 'BOOKING_STARTED':
          dispatch({ type: 'show', step: 'started' })
          return
        case 'BOOKING_CANCELLED':
          dispatch({ type: 'cancelled', notice: null })
          return
        case 'INVALID_TOKEN':
          dispatch({ type: 'show', step: 'invalid-link' })
          return
        default:
          dispatch({ type: 'busy', busy: null })
          dispatch({ type: 'notice', notice: { tone: 'error', text: errorMessage(t, code) } })
      }
    },
    [t],
  )

  const submitDetails = useCallback(
    async (values: DetailsValues) => {
      const slot = state.slot
      if (!slot || state.busy) return
      dispatch({ type: 'busy', busy: 'submitting' })
      const answers = answersById(page.questions, values.answers)
      const notes = values.notes.trim()
      const result = await createBooking(workspace, slug, {
        bookerName: values.name.trim(),
        bookerEmail: values.email.trim(),
        startTime: slot.start,
        endTime: slot.end,
        ...(Object.keys(answers).length > 0 ? { answers } : {}),
        ...(notes ? { notes } : {}),
        ...(values.guests.length > 0 ? { guests: values.guests.map((email) => ({ email })) } : {}),
        timezone: state.timezone,
        locale,
      })
      if (!result.ok) return fail(result.code)
      dispatch({
        type: 'booked',
        details: values,
        booking: {
          id: result.data.bookingId,
          token: result.data.manageToken,
          start: slot.start,
          end: slot.end,
          name: values.name.trim(),
          email: values.email.trim(),
          guests: values.guests,
          meetingUrl: result.data.meetingUrl,
          emailDelivery: result.data.emailDelivery,
          rescheduled: false,
        },
      })
    },
    [fail, locale, page.questions, slug, state.busy, state.slot, state.timezone, workspace],
  )

  const startMove = useCallback(() => {
    dispatch({ type: 'start-move' })
    const day = firstDay(state.booking, state.timezone)
    if (day) dispatch({ type: 'select-date', date: day })
  }, [firstDay, state.booking, state.timezone])

  const stopMove = useCallback(() => dispatch({ type: 'stop-move' }), [])
  const clearPendingMove = useCallback(() => dispatch({ type: 'clear-pending-move' }), [])

  const confirmMove = useCallback(async () => {
    const { booking, pendingMove } = state
    if (!booking?.token || !pendingMove || state.busy) return
    dispatch({ type: 'busy', busy: 'moving' })
    const result = await rescheduleBooking(workspace, booking.id, booking.token, { startTime: pendingMove.start, endTime: pendingMove.end })
    if (!result.ok) return fail(result.code)
    dispatch({
      type: 'moved',
      text: t.notices.rescheduled,
      booking: {
        ...booking,
        start: pendingMove.start,
        end: pendingMove.end,
        meetingUrl: result.data.meetingUrl ?? booking.meetingUrl,
        emailDelivery: result.data.emailDelivery,
        rescheduled: true,
      },
    })
  }, [fail, state, t, workspace])

  const openCancel = useCallback(() => dispatch({ type: 'open-cancel' }), [])
  const closeCancel = useCallback(() => dispatch({ type: 'close-cancel' }), [])

  const confirmCancel = useCallback(
    async (reason: string) => {
      const { booking } = state
      if (!booking?.token || state.busy) return
      dispatch({ type: 'busy', busy: 'cancelling' })
      const result = await cancelBooking(workspace, booking.id, booking.token, reason.trim() || undefined)
      if (!result.ok) return fail(result.code)
      dispatch({
        type: 'cancelled',
        notice: result.data.emailDelivery === 'failed' ? { tone: 'error', text: t.cancel.emailFailed } : null,
      })
    },
    [fail, state, t, workspace],
  )

  return {
    state,
    rules,
    now,
    pickDate,
    pickSlot,
    setTimezone,
    setUse24h,
    showMonth,
    backToPick,
    submitDetails,
    startMove,
    stopMove,
    clearPendingMove,
    confirmMove,
    openCancel,
    closeCancel,
    confirmCancel,
  }
}
