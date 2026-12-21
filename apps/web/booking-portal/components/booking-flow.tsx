import { useEffect, useRef } from 'react'
import { CircleAlert, CircleCheck } from 'lucide-react'
import { Button } from '@weldsuite/ui/components/button'
import { cn } from '@weldsuite/ui/lib/utils'
import { CalendarGrid } from '@/components/calendar-grid'
import { ConfirmationCard } from '@/components/confirmation-card'
import { DetailsForm } from '@/components/details-form'
import { PageInfo } from '@/components/page-info'
import { usePortal } from '@/components/portal-context'
import { RescheduleConfirm } from '@/components/reschedule-confirm'
import { SlotList } from '@/components/slot-list'
import { CancelledCard, InvalidLinkCard, StartedCard } from '@/components/status-cards'
import { StepHeading } from '@/components/step-heading'
import { TimezoneSelect } from '@/components/timezone-select'
import { isDayOpen, lastWindowDay } from '@/lib/calendar-days'
import { accentVars } from '@/lib/color'
import type { PageInfo as PageInfoData } from '@/lib/contract'
import type { ManageStart, Notice } from '@/lib/flow'
import { useBookingFlow, type BookingFlow as BookingFlowState } from '@/lib/use-booking-flow'
import { dateInZone } from '@/lib/zone'

export interface BookingFlowProps {
  workspace: string
  info: PageInfoData
  manage: ManageStart | null
}

/**
 * A booking page: pick a day and a time, give details, see the confirmation;
 * or, from a link in an email, see the booking, cancel it or move it. The
 * state machine is lib/flow.ts and the calls are lib/use-booking-flow.ts;
 * this lays out the step on screen and moves focus to its heading when the
 * step changes.
 */
export function BookingFlow({ workspace, info, manage }: Readonly<BookingFlowProps>) {
  const { t, locale } = usePortal()
  const flow = useBookingFlow({ workspace, info, manage, t, locale })
  const { state } = flow
  const cardRef = useRef<HTMLDivElement>(null)

  // When the step changes, focus its heading: the booker's place moves with the page. Not on the first render.
  const stepKey = `${state.step}/${state.moving ? 'move' : ''}/${state.pendingMove ? 'confirm' : ''}`
  const shownKey = useRef<string | null>(null)
  useEffect(() => {
    const before = shownKey.current
    shownKey.current = stepKey
    if (before === null || before === stepKey) return
    cardRef.current?.querySelector<HTMLElement>('[data-step-heading]')?.focus()
  }, [stepKey])

  return (
    <div ref={cardRef} style={accentVars(info.page.color)} className="w-full max-w-[1040px] overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm">
      {state.notice ? <NoticeBanner notice={state.notice} /> : null}
      <FlowStep flow={flow} info={info} />
    </div>
  )
}

/** The step the flow is on. */
function FlowStep({ flow, info }: Readonly<{ flow: BookingFlowState; info: PageInfoData }>) {
  const { state } = flow
  const { booking, timezone, use24h } = state
  switch (state.step) {
    case 'confirmed':
      if (!booking) return null
      return (
        <ConfirmationCard
          info={info}
          booking={booking}
          timezone={timezone}
          use24h={use24h}
          cancelOpen={state.cancelOpen}
          busy={state.busy}
          onReschedule={state.bookable ? flow.startMove : null}
          onOpenCancel={flow.openCancel}
          onCloseCancel={flow.closeCancel}
          onCancel={(reason) => void flow.confirmCancel(reason)}
        />
      )
    case 'cancelled':
      return <CancelledCard info={info} booking={booking} timezone={timezone} use24h={use24h} canBookAgain={state.bookable} />
    case 'started':
      return <StartedCard info={info} />
    case 'invalid-link':
      return <InvalidLinkCard info={info} />
    case 'details':
      if (!state.slot) return null
      return (
        <div className="grid md:grid-cols-[16rem_minmax(0,1fr)] md:divide-x">
          <PageInfo info={info} headingIsPage={false} timezone={timezone} />
          <DetailsForm
            questions={info.page.questions}
            slot={state.slot}
            timezone={timezone}
            use24h={use24h}
            initial={state.details}
            submitting={state.busy === 'submitting'}
            onBack={flow.backToPick}
            onSubmit={flow.submitDetails}
          />
        </div>
      )
    case 'pick':
      return <PickStep flow={flow} info={info} />
  }
}

/** Pick a day and a time: for a new booking, or the new time of one being moved, which the booker then confirms. */
function PickStep({ flow, info }: Readonly<{ flow: BookingFlowState; info: PageInfoData }>) {
  const { t } = usePortal()
  const { state, rules, now } = flow
  const { booking, timezone } = state
  if (state.moving && state.pendingMove && booking) {
    return (
      <RescheduleConfirm
        current={booking}
        next={state.pendingMove}
        timezone={timezone}
        use24h={state.use24h}
        submitting={state.busy === 'moving'}
        onConfirm={() => void flow.confirmMove()}
        onBack={flow.clearPendingMove}
      />
    )
  }
  return (
    <>
      {state.moving ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted/40 px-4 py-3 md:px-6">
          <StepHeading className="text-sm font-medium">{t.reschedule.pickNew}</StepHeading>
          <Button type="button" variant="link" size="sm" className="px-0" onClick={flow.stopMove}>
            {t.reschedule.keepCurrent}
          </Button>
        </div>
      ) : null}
      <div className="grid md:grid-cols-[15rem_minmax(0,1fr)_14rem] md:divide-x lg:grid-cols-[17rem_minmax(0,1fr)_16rem]">
        <PageInfo info={info} headingIsPage={!state.moving} timezone={null}>
          <TimezoneSelect value={timezone} pageZone={info.page.timezone} now={now} onChange={flow.setTimezone} />
        </PageInfo>
        <CalendarGrid
          month={state.month}
          onMonthChange={flow.showMonth}
          selected={state.date}
          today={dateInZone(now, timezone)}
          last={lastWindowDay(rules, timezone, now)}
          isOpen={(date) => isDayOpen(date, rules, timezone, now)}
          emptyDays={state.emptyDays}
          onSelect={flow.pickDate}
        />
        <SlotList
          date={state.date}
          status={state.slotsStatus}
          slots={state.slots}
          timezone={timezone}
          use24h={state.use24h}
          onUse24hChange={flow.setUse24h}
          currentStart={state.moving && booking ? booking.start : null}
          onPick={flow.pickSlot}
        />
      </div>
    </>
  )
}
/** What the last action did, when it did not move the booker on: an error says so at once (role alert), a success politely. */
function NoticeBanner({ notice }: Readonly<{ notice: Notice }>) {
  const error = notice.tone === 'error'
  return (
    <div
      role={error ? 'alert' : 'status'}
      className={cn(
        'flex items-start gap-2 border-b px-4 py-3 text-sm md:px-6',
        error ? 'bg-destructive/10 text-destructive' : 'bg-green-50 text-green-900 dark:bg-green-950/30 dark:text-green-200',
      )}
    >
      {error ? <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> : <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
      <span>{notice.text}</span>
    </div>
  )
}
