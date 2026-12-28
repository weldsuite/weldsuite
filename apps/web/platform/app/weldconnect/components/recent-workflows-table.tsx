/**
 * "Recent activity" on the WeldConnect overview, drawn like the lists under
 * the WeldBooks dashboard: a small heading with "View all", then the latest
 * runs in a bordered box with the lists' own column header and row (the
 * WeldConnect list row: one line, 53px, a click target that opens the run and
 * a three-dot menu on hover).
 */

import { useId, useMemo } from "react"
import { getLocale } from "@weldsuite/i18n"
import { plural } from "@weldsuite/i18n/plural"
import { useTranslations } from "@weldsuite/i18n/client"
import { DropdownMenuItem, DropdownMenuSeparator } from "@weldsuite/ui/components/dropdown-menu"
import { getIntlLocale } from "@/lib/i18n/date-locale"
import { Link, useRouter } from "@/lib/router"
import { useI18n } from "@/lib/i18n/provider"
import { ExecutionStatusBadge } from "../executions/components/execution-status-badge"
import { ConnectListRow, ConnectRowCell, ConnectRowMenu, RowDate, RowText, RowTitle } from "./connect-list-row"

export interface ActivityItem {
  id: string
  workflowId: string
  /** Run status (`completed`, `running`, `failed`, ...), shown as the same badge as the executions list. */
  status: string
  workflowName: string
  /** How the run started: "Triggered via Schedule". */
  description: string
  /** Duration of the run, or its error message when it failed. */
  detail?: string
  timestamp: Date
  href: string
}

/** Column widths, shared by the header and the rows. Detail and time drop out on narrow screens. */
const COLUMNS = {
  workflow: "flex-1",
  // Fits "Waiting for approval" with its icon in every language; a phone cuts it off.
  status: "w-[120px] shrink-0 sm:w-[200px]",
  detail: "hidden w-[220px] shrink-0 lg:flex",
  time: "hidden w-[110px] shrink-0 justify-end sm:flex",
}

function formatRelativeTime(
  date: Date | string,
  justNowLabel: string,
  translate: (path: string, params?: Record<string, unknown>) => string,
): string {
  const now = new Date()
  const then = new Date(date)
  const diffMs = now.getTime() - then.getTime()
  const diffMinutes = Math.floor(diffMs / (1000 * 60))
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60))
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24))

  if (diffMinutes < 1) return justNowLabel
  if (diffMinutes < 60) {
    return plural(diffMinutes, {
      one: translate('sweep.weldconnect.recentActivityTable.minuteAgo', { count: diffMinutes }),
      other: translate('sweep.weldconnect.recentActivityTable.minutesAgo', { count: diffMinutes }),
    }, getLocale())
  }
  if (diffHours < 24) {
    return plural(diffHours, {
      one: translate('sweep.weldconnect.recentActivityTable.hourAgo', { count: diffHours }),
      other: translate('sweep.weldconnect.recentActivityTable.hoursAgo', { count: diffHours }),
    }, getLocale())
  }
  if (diffDays < 7) {
    return plural(diffDays, {
      one: translate('sweep.weldconnect.recentActivityTable.dayAgo', { count: diffDays }),
      other: translate('sweep.weldconnect.recentActivityTable.daysAgo', { count: diffDays }),
    }, getLocale())
  }
  return then.toLocaleDateString(getIntlLocale(getLocale()))
}

export function RecentActivityTable({ activities }: Readonly<{ activities: ActivityItem[] }>) {
  const router = useRouter()
  const { t } = useI18n()
  const st = useTranslations()
  const headingId = useId()
  const tr = t.weldconnect.components.recentActivity

  // The dashboard renders this every second while a run is active (its elapsed time ticks): keep the rows stable.
  const rows = useMemo(
    () =>
      activities.map((activity) => ({
        ...activity,
        time: formatRelativeTime(activity.timestamp, t.weldconnect.executions.justNow, st),
      })),
    [activities, t, st],
  )

  return (
    <section aria-labelledby={headingId} className="min-w-0 space-y-3">
      <div className="flex items-center justify-between gap-4">
        <h3 id={headingId} className="text-sm font-semibold">{tr.recentActivity}</h3>
        <Link href="/weldconnect/executions" className="text-sm text-muted-foreground hover:text-foreground hover:underline">
          {tr.viewAll}
        </Link>
      </div>

      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{tr.noActivity}</p>
      ) : (
        <div className="overflow-hidden rounded-lg border [&>*:last-child]:border-b-0">
          <div className="hidden h-[35px] items-center gap-4 border-b border-border/70 px-4 md:flex">
            {[
              { id: "workflow", label: t.weldconnect.executions.columns.workflow },
              { id: "status", label: tr.status },
              { id: "detail", label: tr.detail },
              { id: "time", label: tr.time },
            ].map((column) => (
              <div key={column.id} className={COLUMNS[column.id as keyof typeof COLUMNS]}>
                <span className="text-xs font-medium text-muted-foreground">{column.label}</span>
              </div>
            ))}
            <div className="w-[40px]" />
          </div>

          {rows.map((row) => (
            <ConnectListRow
              key={row.id}
              label={row.workflowName}
              onOpen={() => router.push(row.href)}
              menu={
                <ConnectRowMenu label={tr.actions}>
                  <DropdownMenuItem onClick={() => navigator.clipboard.writeText(row.id)}>
                    {t.weldconnect.recentActivityTable.copyId}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => router.push(`/weldconnect/workflows/${row.workflowId}`)}>
                    {tr.viewWorkflow}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => router.push(row.href)}>{tr.viewDetails}</DropdownMenuItem>
                </ConnectRowMenu>
              }
            >
              <ConnectRowCell width={COLUMNS.workflow}>
                <RowTitle>{row.workflowName}</RowTitle>
                <span className="hidden min-w-0 truncate text-sm text-muted-foreground md:inline">{row.description}</span>
              </ConnectRowCell>
              <ConnectRowCell width={COLUMNS.status}>
                <ExecutionStatusBadge status={row.status} />
              </ConnectRowCell>
              <ConnectRowCell width={COLUMNS.detail}>
                <span className="min-w-0" title={row.detail || undefined}>
                  <RowText>{row.detail}</RowText>
                </span>
              </ConnectRowCell>
              <ConnectRowCell width={COLUMNS.time}>
                <RowDate>{row.time}</RowDate>
              </ConnectRowCell>
            </ConnectListRow>
          ))}
        </div>
      )}
    </section>
  )
}
