import { ArrowDown, Loader2 } from 'lucide-react'
import { Button } from '@weldsuite/ui/components/button'
import { usePortal } from '@/components/portal-context'
import { StepHeading } from '@/components/step-heading'
import type { Slot } from '@/lib/contract'
import { formatDate, formatTime } from '@/lib/zone'

export interface RescheduleConfirmProps {
  /** The booking's current time. */
  current: { start: string; end: string }
  next: Slot
  timezone: string
  use24h: boolean
  submitting: boolean
  onConfirm: () => void
  onBack: () => void
}

/** Moving a booking is not undone by a stray click: the new time is shown beside the old one, and asked for. */
export function RescheduleConfirm({ current, next, timezone, use24h, submitting, onConfirm, onBack }: Readonly<RescheduleConfirmProps>) {
  const { t, intl } = usePortal()
  const when = (value: { start: string; end: string }) => (
    <>
      <p className="font-medium tabular-nums">{formatDate(new Date(value.start), timezone, intl)}</p>
      <p className="text-sm text-muted-foreground tabular-nums">
        {formatTime(new Date(value.start), timezone, intl, use24h)} – {formatTime(new Date(value.end), timezone, intl, use24h)} · {timezone}
      </p>
    </>
  )
  return (
    <div className="mx-auto flex w-full max-w-lg flex-col gap-5 px-4 py-8 md:px-8 md:py-12">
      <StepHeading className="text-xl font-semibold">{t.reschedule.confirmTitle}</StepHeading>
      <div className="flex flex-col gap-3">
        <section className="rounded-lg border p-4 text-muted-foreground">
          <h2 className="mb-1 text-xs font-medium uppercase">{t.reschedule.currentTime}</h2>
          {when(current)}
        </section>
        <ArrowDown className="mx-auto size-4 text-muted-foreground" aria-hidden="true" />
        <section className="rounded-lg border-2 p-4">
          <h2 className="mb-1 text-xs font-medium uppercase text-muted-foreground">{t.reschedule.newTime}</h2>
          {when(next)}
        </section>
      </div>
      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="outline" disabled={submitting} onClick={onBack}>
          {t.reschedule.back}
        </Button>
        <Button type="button" disabled={submitting} onClick={onConfirm} className="accent-fill hover:opacity-90">
          {submitting ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
          {submitting ? t.reschedule.rescheduling : t.reschedule.confirm}
        </Button>
      </div>
    </div>
  )
}
