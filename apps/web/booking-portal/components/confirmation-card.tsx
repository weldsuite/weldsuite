import { useEffect, useId, useRef } from 'react'
import { CalendarPlus, CheckCircle2, ExternalLink, Loader2, TriangleAlert, Video } from 'lucide-react'
import { Button } from '@weldsuite/ui/components/button'
import { Label } from '@weldsuite/ui/components/label'
import { Textarea } from '@weldsuite/ui/components/textarea'
import { usePortal } from '@/components/portal-context'
import { locationText } from '@/components/page-info'
import { StepHeading } from '@/components/step-heading'
import { calendarLocationOf, isHttpUrl, joinUrlOf } from '@/lib/location'
import { googleCalendarUrl, icsDataUrl, type CalendarEntry } from '@/lib/calendar-links'
import type { PageInfo } from '@/lib/contract'
import type { Booking, Busy } from '@/lib/flow'
import { fill as fillIn, type PortalStrings } from '@/lib/i18n'
import { formatDate, formatTime } from '@/lib/zone'

export interface ConfirmationCardProps {
  info: PageInfo
  booking: Booking
  timezone: string
  use24h: boolean
  /** The "cancel this meeting?" panel is open. */
  cancelOpen: boolean
  busy: Busy
  /** Null when the booking's page takes no more bookings: it can be cancelled, not moved. */
  onReschedule: (() => void) | null
  onOpenCancel: () => void
  onCloseCancel: () => void
  onCancel: (reason: string) => void
}

/** The page's own words, else "we sent the details to {email}" when the address is known and the email went out. */
function confirmationMessage(page: PageInfo['page'], booking: Booking, t: PortalStrings): string | null {
  if (page.confirmationMessage) return page.confirmationMessage
  if (!booking.email || booking.emailDelivery === 'failed') return null
  return fillIn(booking.rescheduled ? t.confirmed.rescheduledMessage : t.confirmed.defaultMessage, { email: booking.email })
}

/** The booking, confirmed: what, when, who, where, and what can be done with it. */
export function ConfirmationCard({ info, booking, timezone, use24h, cancelOpen, busy, onReschedule, onOpenCancel, onCloseCancel, onCancel }: Readonly<ConfirmationCardProps>) {
  const { t, fill, intl } = usePortal()
  const { page, workspace } = info
  const host = info.host.name.trim() || workspace.name
  const start = new Date(booking.start)
  const end = new Date(booking.end)
  const message = confirmationMessage(page, booking, t)
  const manageable = booking.token !== null

  return (
    <div className="mx-auto flex w-full max-w-lg flex-col items-center gap-4 px-4 py-8 text-center md:px-8 md:py-12">
      <div className="inline-flex items-center gap-2 rounded-2xl border px-4 py-2 text-sm font-medium text-green-800 dark:text-green-300">
        <CheckCircle2 className="size-4" aria-hidden="true" />
        {t.confirmed.badge}
      </div>
      <StepHeading className="text-2xl font-semibold">{booking.rescheduled ? t.confirmed.rescheduledTitle : t.confirmed.title}</StepHeading>
      {message ? <p className="text-sm text-muted-foreground text-pretty whitespace-pre-line">{message}</p> : null}

      {booking.emailDelivery === 'failed' ? <Warning>{fill(t.confirmed.emailFailed, { host })}</Warning> : null}
      {booking.emailDelivery === 'partial' ? <Warning>{t.confirmed.emailPartial}</Warning> : null}

      <dl className="w-full divide-y text-start text-sm">
        <Row term={t.confirmed.what}>
          <span className="font-medium">{page.name}</span>
        </Row>
        <Row term={t.confirmed.when}>
          <p className="font-medium tabular-nums">{formatDate(start, timezone, intl)}</p>
          <p className="text-xs text-muted-foreground tabular-nums">
            {formatTime(start, timezone, intl, use24h)} – {formatTime(end, timezone, intl, use24h)} · {timezone}
          </p>
        </Row>
        <WhoRow host={host} workspaceName={workspace.name} booking={booking} />
        <WhereRow page={page} booking={booking} />
      </dl>

      {manageable && cancelOpen ? <CancelPanel host={host} busy={busy} onCancel={onCancel} onKeep={onCloseCancel} /> : null}
      {manageable && !cancelOpen ? <ChangeLinks onReschedule={onReschedule} onOpenCancel={onOpenCancel} /> : null}
      {manageable && booking.email && booking.emailDelivery !== 'failed' && !cancelOpen ? <p className="text-xs text-muted-foreground text-pretty">{t.confirmed.manageNote}</p> : null}

      <AddToCalendar info={info} booking={booking} />
    </div>
  )
}

/** The host, the booker and their guests. */
function WhoRow({ host, workspaceName, booking }: Readonly<{ host: string; workspaceName: string; booking: Booking }>) {
  const { t } = usePortal()
  return (
    <Row term={t.confirmed.who}>
      <ul className="flex flex-col gap-2">
        <li className="min-w-0">
          <span className="font-medium">{host}</span> <Badge>{t.confirmed.hostBadge}</Badge>
          {host === workspaceName ? null : <p className="truncate text-xs text-muted-foreground">{workspaceName}</p>}
        </li>
        {booking.name ? (
          <li className="min-w-0">
            <span className="font-medium">{booking.name}</span>
            {booking.email ? <p className="truncate text-xs text-muted-foreground">{booking.email}</p> : null}
          </li>
        ) : null}
        {booking.guests.map((guest) => (
          <li key={guest} className="min-w-0 truncate">
            {guest} <Badge>{t.confirmed.guestBadge}</Badge>
          </li>
        ))}
      </ul>
    </Row>
  )
}

/** Where the meeting is: a join link for a video meeting, else the place the page names. */
function WhereRow({ page, booking }: Readonly<{ page: PageInfo['page']; booking: Booking }>) {
  const { t } = usePortal()
  const where = locationText(t, page)
  if (!where) return null
  const joinUrl = joinUrlOf({ locationType: page.locationType, locationValue: page.locationValue, meetingUrl: booking.meetingUrl })
  const link = joinUrl && isHttpUrl(joinUrl) ? joinUrl : null
  const typedValue = page.locationType === 'video' ? null : page.locationValue
  return (
    <Row term={t.confirmed.where}>
      {link ? (
        <a href={link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-medium underline-offset-4 hover:underline">
          <Video className="size-4" aria-hidden="true" />
          {t.confirmed.joinMeeting}
          <ExternalLink className="size-3.5 text-muted-foreground" aria-hidden="true" />
        </a>
      ) : (
        <span className="font-medium">{where}</span>
      )}
      {link ? <p className="break-all text-xs text-muted-foreground">{link}</p> : null}
      {typedValue ? <p className="break-words text-xs text-muted-foreground">{typedValue}</p> : null}
    </Row>
  )
}

/** "Need to make a change? Reschedule or Cancel"; only Cancel when the booking can no longer be moved. */
function ChangeLinks({ onReschedule, onOpenCancel }: Readonly<{ onReschedule: (() => void) | null; onOpenCancel: () => void }>) {
  const { t } = usePortal()
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 border-t pt-6 text-sm">
      <span>{t.confirmed.changePrompt}</span>
      {onReschedule ? (
        <>
          <Button type="button" variant="link" className="h-auto p-0" onClick={onReschedule}>
            {t.confirmed.reschedule}
          </Button>
          <span className="text-muted-foreground">{t.confirmed.or}</span>
        </>
      ) : null}
      <Button type="button" variant="link" className="h-auto p-0" onClick={onOpenCancel}>
        {t.confirmed.cancel}
      </Button>
    </div>
  )
}

/** Add the meeting to Google Calendar, or download it as an `.ics` file. */
function AddToCalendar({ info, booking }: Readonly<{ info: PageInfo; booking: Booking }>) {
  const { t, fill } = usePortal()
  const { page, workspace } = info
  const joinUrl = joinUrlOf({ locationType: page.locationType, locationValue: page.locationValue, meetingUrl: booking.meetingUrl })
  const entry: CalendarEntry = {
    title: page.name,
    start: booking.start,
    end: booking.end,
    location: calendarLocationOf({ locationType: page.locationType, locationValue: page.locationValue, meetingUrl: booking.meetingUrl }),
    details: [fill(t.confirmed.bookedWith, { host: workspace.name }), ...(joinUrl ? [fill(t.confirmed.joinLine, { url: joinUrl })] : [])].join('\n'),
    uid: booking.id,
  }
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 text-sm">
      <span className="flex items-center gap-1.5">
        <CalendarPlus className="size-4" aria-hidden="true" />
        {t.confirmed.addToCalendar}
      </span>
      <Button asChild variant="outline" size="sm">
        <a href={googleCalendarUrl(entry)} target="_blank" rel="noreferrer">
          {t.confirmed.googleCalendar}
        </a>
      </Button>
      <Button asChild variant="outline" size="sm">
        <a href={icsDataUrl(entry)} download="booking.ics">
          {t.confirmed.downloadIcs}
        </a>
      </Button>
    </div>
  )
}

function Row({ term, children }: Readonly<{ term: string; children: React.ReactNode }>) {
  return (
    <div className="grid grid-cols-[5.5rem_1fr] gap-4 py-4">
      <dt className="text-muted-foreground">{term}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  )
}

function Badge({ children }: Readonly<{ children: React.ReactNode }>) {
  return <span className="ms-1 inline-flex h-5 items-center rounded bg-muted px-1.5 text-xs font-medium text-muted-foreground">{children}</span>
}

function Warning({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <p role="status" className="flex max-w-md items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-start text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </p>
  )
}

/** "Cancel this meeting?" with an optional reason: shown in place of the change links. */
function CancelPanel({ host, busy, onCancel, onKeep }: Readonly<{ host: string; busy: Busy; onCancel: (reason: string) => void; onKeep: () => void }>) {
  const { t, fill } = usePortal()
  const id = useId()
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  const cancelling = busy === 'cancelling'
  // The panel opens in place of the links the booker pressed: land on its first field.
  useEffect(() => {
    reasonRef.current?.focus()
  }, [])
  return (
    <section aria-labelledby={`${id}-title`} className="flex w-full flex-col gap-3 border-t pt-6 text-start">
      <h2 id={`${id}-title`} className="text-base font-semibold">
        {t.cancel.confirmTitle}
      </h2>
      <p className="text-sm text-muted-foreground">{fill(t.cancel.confirmBody, { host })}</p>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-reason`}>{t.cancel.reasonLabel}</Label>
        <Textarea id={`${id}-reason`} ref={reasonRef} rows={2} maxLength={2000} />
      </div>
      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="outline" disabled={cancelling} onClick={onKeep}>
          {t.cancel.keep}
        </Button>
        <Button type="button" variant="destructive" disabled={cancelling} onClick={() => onCancel(reasonRef.current?.value ?? '')}>
          {cancelling ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
          {cancelling ? t.cancel.cancelling : t.cancel.yes}
        </Button>
      </div>
    </section>
  )
}
