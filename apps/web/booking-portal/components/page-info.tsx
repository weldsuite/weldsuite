import { Clock, Globe, MapPin } from 'lucide-react'
import { usePortal } from '@/components/portal-context'
import { StepHeading } from '@/components/step-heading'
import type { PageInfo as PageInfoData } from '@/lib/contract'
import { locationKindOf } from '@/lib/location'
import type { PortalStrings } from '@/lib/i18n'
import { fill as fillText } from '@/lib/i18n'

/** `30 min`, `1 h`, `1 h 30 min`. */
export function durationText(t: PortalStrings, minutes: number): string {
  if (minutes < 60) return fillText(t.info.minutes, { minutes })
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest > 0 ? fillText(t.info.hoursMinutes, { hours, minutes: rest }) : fillText(t.info.hours, { hours })
}

/** The label of where a page meets: `WeldMeet video call`, `Phone call`, … */
export function locationText(t: PortalStrings, page: Pick<PageInfoData['page'], 'locationType' | 'locationValue'>): string | null {
  const kind = locationKindOf(page)
  return kind ? t.location[kind] : null
}

/**
 * Who is being booked and what for: the workspace's logo and name, the host,
 * the page's name and description, its length and where it meets. The page's
 * name is the heading of the step the booker lands on first.
 */
export function PageInfo({ info, headingIsPage, timezone, children }: Readonly<{ info: PageInfoData; headingIsPage: boolean; timezone: string | null; children?: React.ReactNode }>) {
  const { t } = usePortal()
  const { workspace, host, page } = info
  const hostName = host.name.trim() || workspace.name
  const where = locationText(t, page)
  return (
    <div className="flex min-w-0 flex-col gap-4 p-4 md:p-6">
      <div className="flex items-center gap-3">
        {workspace.logoUrl ? (
          <img src={workspace.logoUrl} alt="" referrerPolicy="no-referrer" className="size-10 shrink-0 rounded-full object-cover" />
        ) : (
          <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold text-muted-foreground">
            {workspace.name.trim().charAt(0).toUpperCase()}
          </span>
        )}
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{workspace.name}</p>
          {hostName !== workspace.name ? <p className="truncate text-xs text-muted-foreground">{hostName}</p> : null}
        </div>
      </div>
      <div className="flex flex-col gap-2">
        {headingIsPage ? <StepHeading className="text-xl font-semibold leading-tight">{page.name}</StepHeading> : <p className="text-xl font-semibold leading-tight text-balance">{page.name}</p>}
        {page.description ? <p className="text-sm text-muted-foreground text-pretty whitespace-pre-line">{page.description}</p> : null}
      </div>
      <dl className="flex flex-col gap-2 text-sm text-muted-foreground">
        <div className="flex items-center gap-2.5">
          <dt>
            <Clock className="size-4" aria-hidden="true" />
            <span className="sr-only">{t.info.durationLabel}</span>
          </dt>
          <dd className="tabular-nums">{durationText(t, page.duration)}</dd>
        </div>
        {where ? (
          <div className="flex items-center gap-2.5">
            <dt>
              <MapPin className="size-4" aria-hidden="true" />
              <span className="sr-only">{t.info.locationLabel}</span>
            </dt>
            <dd>{where}</dd>
          </div>
        ) : null}
        {timezone ? (
          <div className="flex items-center gap-2.5">
            <dt>
              <Globe className="size-4" aria-hidden="true" />
              <span className="sr-only">{t.info.timezoneLabel}</span>
            </dt>
            <dd>{timezone}</dd>
          </div>
        ) : null}
      </dl>
      {children}
    </div>
  )
}
