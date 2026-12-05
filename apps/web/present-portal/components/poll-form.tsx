import { useId, useState, type FormEvent } from 'react'
import type { PollAnswer, ShowPoll } from '@weldsuite/app-api-client/schemas/presentations'
import { Button } from '@weldsuite/ui/components/button'
import { Checkbox } from '@weldsuite/ui/components/checkbox'
import { Input } from '@weldsuite/ui/components/input'
import { Label } from '@weldsuite/ui/components/label'
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group'
import { usePortal } from '@/components/portal-context'
import { RankingList } from '@/components/ranking-list'
import { ApiError } from '@/lib/client/api'
import { MAX_SCORE_BUTTONS, buildAnswer, choiceLimit, draftFromAnswer, emptyDraft, scoreRange, toggleChoice, voteName, type PollDraft } from '@/lib/poll-answer'

interface PollFormProps {
  poll: ShowPoll
  /** The answer this device already sent, to change it. */
  submitted: PollAnswer | null
  /** Sends the vote; rejects with an ApiError when it is refused. */
  onSubmit: (answer: PollAnswer, name: string | undefined) => Promise<void>
  /** A sentence for the page's polite live region. */
  onAnnounce: (message: string) => void
}

type Status = { kind: 'idle' } | { kind: 'sending' } | { kind: 'sent'; changed: boolean } | { kind: 'error'; message: string }

/** The form for one open poll, whichever kind it is. */
export function PollForm({ poll, submitted, onSubmit, onAnnounce }: Readonly<PollFormProps>) {
  const { t, fill } = usePortal()
  const ids = useId()
  const [draft, setDraft] = useState<PollDraft>(() => (submitted ? draftFromAnswer(poll, submitted) : emptyDraft(poll)))
  const [name, setName] = useState('')
  const [status, setStatus] = useState<Status>(submitted ? { kind: 'sent', changed: false } : { kind: 'idle' })
  const [limited, setLimited] = useState(false)
  const limit = choiceLimit(poll)

  const edit = (next: PollDraft) => {
    setDraft(next)
    setLimited(false)
    if (status.kind !== 'sending') setStatus({ kind: 'idle' })
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const answer = buildAnswer(poll, draft)
    if (!answer) {
      setStatus({ kind: 'error', message: t.poll.chooseFirst })
      return
    }
    const changed = submitted !== null || status.kind === 'sent'
    setStatus({ kind: 'sending' })
    try {
      await onSubmit(answer, voteName(poll, name))
      setStatus({ kind: 'sent', changed })
      onAnnounce(changed ? t.poll.updated : t.poll.sent)
    } catch (error) {
      const message = error instanceof ApiError ? (error.status === 429 ? t.poll.rateLimited : error.status >= 400 && error.status < 500 ? t.poll.notOpen : t.poll.error) : t.poll.error
      setStatus({ kind: 'error', message })
      onAnnounce(message)
    }
  }

  const hint =
    poll.kind === 'single'
      ? t.poll.singleHint
      : poll.kind === 'multiple'
        ? poll.maxChoices
          ? fill(t.poll.multipleHint, { max: limit })
          : t.poll.multipleHintAny
        : poll.kind === 'rating'
          ? t.poll.ratingHint
          : t.poll.rankingHint
  const sending = status.kind === 'sending'
  const sent = status.kind === 'sent' || submitted !== null

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-3" disabled={sending}>
        <legend className="mb-1 text-sm text-muted-foreground">{hint}</legend>

        {draft.kind === 'single' ? (
          <RadioGroup value={draft.option ?? ''} onValueChange={(option) => edit({ kind: 'single', option })} aria-label={poll.question}>
            {poll.options.map((o) => (
              <Label key={o.id} htmlFor={`${ids}-${o.id}`} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border bg-card p-3 text-sm font-normal has-[[data-state=checked]]:border-primary">
                <RadioGroupItem id={`${ids}-${o.id}`} value={o.id} />
                <span className="break-words">{o.label}</span>
              </Label>
            ))}
          </RadioGroup>
        ) : null}

        {draft.kind === 'multiple' ? (
          <div role="group" aria-label={poll.question} className="flex flex-col gap-2">
            {poll.options.map((o) => {
              const checked = draft.options.includes(o.id)
              return (
                <Label key={o.id} htmlFor={`${ids}-${o.id}`} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border bg-card p-3 text-sm font-normal has-[[data-state=checked]]:border-primary">
                  <Checkbox
                    id={`${ids}-${o.id}`}
                    checked={checked}
                    onCheckedChange={() => {
                      const next = toggleChoice(draft.options, o.id, limit)
                      edit({ kind: 'multiple', options: next.selected })
                      setLimited(next.limited)
                    }}
                  />
                  <span className="break-words">{o.label}</span>
                </Label>
              )
            })}
            {limited ? (
              <p role="status" className="text-sm text-destructive">
                {fill(t.poll.maxReached, { max: limit })}
              </p>
            ) : null}
          </div>
        ) : null}

        {draft.kind === 'rating' ? <RatingInput poll={poll} score={draft.score} onChange={(score) => edit({ kind: 'rating', score })} idPrefix={ids} /> : null}

        {draft.kind === 'ranking' ? <RankingList options={poll.options} order={draft.order} onChange={(order) => edit({ kind: 'ranking', order })} onAnnounce={onAnnounce} disabled={sending} /> : null}
      </fieldset>

      {poll.names === 'optional' ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${ids}-name`}>{t.poll.nameLabel}</Label>
          <Input id={`${ids}-name`} value={name} maxLength={100} autoComplete="nickname" aria-describedby={`${ids}-name-hint`} onChange={(e) => setName(e.target.value)} />
          <p id={`${ids}-name-hint`} className="text-xs text-muted-foreground">
            {t.poll.nameHint}
          </p>
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <Button type="submit" disabled={sending}>
          {sending ? t.poll.sending : sent ? t.poll.update : t.poll.submit}
        </Button>
        {status.kind === 'sent' ? (
          <p className="text-sm text-muted-foreground">{status.changed ? t.poll.updated : t.poll.sent}</p>
        ) : null}
        {status.kind === 'error' ? (
          <p role="alert" className="text-sm text-destructive">
            {status.message}
          </p>
        ) : null}
      </div>
    </form>
  )
}

/** Scores as a row of buttons, or a slider when the scale is long. */
function RatingInput({ poll, score, onChange, idPrefix }: Readonly<{ poll: ShowPoll; score: number | null; onChange: (score: number) => void; idPrefix: string }>) {
  const { t, fill } = usePortal()
  const scores = scoreRange(poll)
  const first = scores[0] as number
  const last = scores[scores.length - 1] as number
  const scale = fill(t.poll.ratingScale, { min: first, max: last })

  if (scores.length > MAX_SCORE_BUTTONS) {
    return (
      <div className="flex flex-col gap-2">
        <input
          type="range"
          min={first}
          max={last}
          step={1}
          value={score ?? first}
          aria-label={poll.question}
          aria-valuetext={score === null ? scale : String(score)}
          className="w-full accent-primary"
          onChange={(e) => onChange(Number(e.target.value))}
          onPointerDown={() => score === null && onChange(first)}
        />
        <div className="flex justify-between text-xs text-muted-foreground">
          <span>{poll.scale?.minLabel ?? first}</span>
          <output className="font-medium text-foreground">{score ?? '–'}</output>
          <span>{poll.scale?.maxLabel ?? last}</span>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <div role="radiogroup" aria-label={`${poll.question} (${scale})`} className="flex flex-wrap gap-2">
        {scores.map((s) => (
          <label key={s} htmlFor={`${idPrefix}-score-${s}`} className="cursor-pointer">
            <input id={`${idPrefix}-score-${s}`} type="radio" name={`${idPrefix}-score`} value={s} checked={score === s} onChange={() => onChange(s)} className="peer sr-only" />
            <span className="inline-flex size-11 items-center justify-center rounded-lg border bg-card text-sm font-medium tabular-nums peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring/50">
              {s}
            </span>
          </label>
        ))}
      </div>
      {poll.scale?.minLabel || poll.scale?.maxLabel ? (
        <div className="flex justify-between text-xs text-muted-foreground">
          <span>{poll.scale.minLabel ?? ''}</span>
          <span>{poll.scale.maxLabel ?? ''}</span>
        </div>
      ) : null}
    </div>
  )
}
