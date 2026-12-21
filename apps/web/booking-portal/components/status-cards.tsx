import { CalendarX2, Clock3, LinkIcon } from 'lucide-react'
import { Button } from '@weldsuite/ui/components/button'
import { usePortal } from '@/components/portal-context'
import { StepHeading } from '@/components/step-heading'
import type { PageInfo } from '@/lib/contract'
import type { Booking } from '@/lib/flow'
import { formatDate, formatTime } from '@/lib/zone'

function hostName(info: PageInfo): string {
  return info.host.name.trim() || info.workspace.name
}

function Card({ icon, badge, children }: Readonly<{ icon: React.ReactNode; badge?: string; children: React.ReactNode }>) {
  return (
    <div className="mx-auto flex w-full max-w-lg flex-col items-center gap-4 px-4 py-10 text-center md:px-8 md:py-14">
      {badge ? (
        <div className="inline-flex items-center gap-2 rounded-2xl border px-4 py-2 text-sm font-medium text-muted-foreground">
          {icon}
          {badge}
        </div>
      ) : (
        <span className="text-muted-foreground">{icon}</span>
      )}
      {children}
    </div>
  )
}

/** The page's own address, without the manage link's parameters: a fresh booking. */
function BookAgain({ info, label }: Readonly<{ info: PageInfo; label: string }>) {
  return (
    <Button asChild className="accent-fill mt-2 hover:opacity-90">
      <a href={`/${encodeURIComponent(info.workspace.slug)}/${encodeURIComponent(info.page.slug)}`}>{label}</a>
    </Button>
  )
}

interface CancelledCardProps {
  info: PageInfo
  booking: Booking | null
  timezone: string
  use24h: boolean
  /** The page still takes bookings, so a new one can be made there. */
  canBookAgain: boolean
}

/** The booking was cancelled (now, or earlier). */
export function CancelledCard({ info, booking, timezone, use24h, canBookAgain }: Readonly<CancelledCardProps>) {
  const { t, fill, intl } = usePortal()
  const start = booking ? new Date(booking.start) : null
  return (
    <Card icon={<CalendarX2 className="size-4" aria-hidden="true" />} badge={t.cancel.badge}>
      <StepHeading className="text-2xl font-semibold">{t.cancel.title}</StepHeading>
      <p className="text-sm text-muted-foreground text-pretty">{fill(t.cancel.body, { host: hostName(info) })}</p>
      {start ? (
        <p className="text-sm text-muted-foreground line-through tabular-nums">
          {info.page.name} · {formatDate(start, timezone, intl)} · {formatTime(start, timezone, intl, use24h)}
        </p>
      ) : null}
      {canBookAgain ? <BookAgain info={info} label={t.cancel.bookAgain} /> : null}
    </Card>
  )
}

/** The booking has begun: it can no longer be changed here. */
export function StartedCard({ info }: Readonly<{ info: PageInfo }>) {
  const { t, fill } = usePortal()
  return (
    <Card icon={<Clock3 className="size-8" aria-hidden="true" />}>
      <StepHeading className="text-2xl font-semibold">{t.started.title}</StepHeading>
      <p className="text-sm text-muted-foreground text-pretty">{fill(t.started.body, { host: hostName(info) })}</p>
    </Card>
  )
}

/** The link in the email did not open a booking. */
export function InvalidLinkCard({ info }: Readonly<{ info: PageInfo }>) {
  const { t } = usePortal()
  return (
    <Card icon={<LinkIcon className="size-8" aria-hidden="true" />}>
      <StepHeading className="text-2xl font-semibold">{t.invalidLink.title}</StepHeading>
      <p className="text-sm text-muted-foreground text-pretty">{t.invalidLink.body}</p>
      <BookAgain info={info} label={t.invalidLink.bookNew} />
    </Card>
  )
}
