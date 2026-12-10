import type { PollResult, ShowPoll } from '@weldsuite/app-api-client/schemas/presentations'
import { usePortal } from '@/components/portal-context'
import { formatNumber } from '@/lib/i18n'
import { scoreRange } from '@/lib/poll-answer'

interface Row {
  key: string
  label: string
  count: number
}

/** The rows of a result: options in poll order (ranking: best first), scores low to high. */
export function resultRows(poll: ShowPoll, result: PollResult): Row[] {
  if (poll.kind === 'rating') return scoreRange(poll).map((score) => ({ key: String(score), label: String(score), count: result.counts[String(score)] ?? 0 }))
  const rows = poll.options.map((o) => ({ key: o.id, label: o.label, count: result.counts[o.id] ?? 0 }))
  return poll.kind === 'ranking' ? [...rows].sort((a, b) => b.count - a.count) : rows
}

/** What a bar's width is a share of: all answers for single choice and rating, respondents for multiple choice, the best score for ranking. */
export function resultTotal(poll: ShowPoll, result: PollResult, rows: readonly Row[]): number {
  if (poll.kind === 'multiple') return result.responses
  if (poll.kind === 'ranking') return Math.max(0, ...rows.map((r) => r.count))
  return rows.reduce((sum, r) => sum + r.count, 0)
}

export function PollResults({ poll, result }: Readonly<{ poll: ShowPoll; result: PollResult | undefined }>) {
  const { t, fill, locale } = usePortal()
  if (!result || result.responses === 0) return <p className="text-sm text-muted-foreground">{t.poll.noResultsYet}</p>
  const rows = resultRows(poll, result)
  const total = resultTotal(poll, result, rows)
  const unit = poll.kind === 'ranking' ? t.poll.points : t.poll.votes
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">{result.responses === 1 ? t.poll.oneResponse : fill(t.poll.responses, { count: formatNumber(result.responses, locale) })}</p>
      {poll.kind === 'rating' && result.average !== undefined ? <p className="text-sm font-medium">{fill(t.poll.average, { value: formatNumber(result.average, locale, 1) })}</p> : null}
      <ul className="flex flex-col gap-2">
        {rows.map((row) => {
          const percent = total > 0 ? Math.round((row.count / total) * 100) : 0
          return (
            <li key={row.key} className="flex flex-col gap-1">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span>{row.label}</span>
                <span className="tabular-nums text-muted-foreground">{fill(unit, { count: formatNumber(row.count, locale) })}</span>
              </div>
              <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
