import type { PollAnswer, PollResult } from '@weldsuite/app-api-client/schemas/presentations'
import { PollForm } from '@/components/poll-form'
import { PollResults } from '@/components/poll-results'
import { usePortal } from '@/components/portal-context'
import type { VisiblePoll } from '@/lib/show-state'

interface PollPanelProps {
  visible: VisiblePoll
  result: PollResult | undefined
  submitted: PollAnswer | null
  onSubmit: (answer: PollAnswer, name: string | undefined) => Promise<void>
  onAnnounce: (message: string) => void
}

/** The poll the presenter opened: its form while it is open, its results while the presenter shows them. */
export function PollPanel({ visible, result, submitted, onSubmit, onAnnounce }: Readonly<PollPanelProps>) {
  const { t } = usePortal()
  const { poll, state } = visible
  return (
    <section aria-labelledby="poll-heading" className="flex flex-col gap-4 rounded-xl border bg-card p-4 sm:p-6">
      <div className="flex flex-col gap-1">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t.poll.heading}</p>
        <h2 id="poll-heading" className="text-lg font-semibold">
          {poll.question}
        </h2>
      </div>
      {state.showResults ? (
        <div>
          <h3 className="mb-2 text-sm font-medium">{t.poll.results}</h3>
          <PollResults poll={poll} result={result} />
        </div>
      ) : null}
      {state.open ? <PollForm key={poll.id} poll={poll} submitted={submitted} onSubmit={onSubmit} onAnnounce={onAnnounce} /> : state.showResults ? null : <p className="text-sm text-muted-foreground">{t.poll.closed}</p>}
    </section>
  )
}
