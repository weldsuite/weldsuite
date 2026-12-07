import { Button } from '@weldsuite/ui/components/button'
import { Label } from '@weldsuite/ui/components/label'
import { Textarea } from '@weldsuite/ui/components/textarea'
import { DETAILS_MAX, UNSUBSCRIBE_REASONS, type FailureReason, type RecipientPage, type UnsubscribeReason, type UnsubscribeScope } from '@/lib/contract'
import { fill, type PortalStrings } from '@/lib/i18n'
import { useFocusOnMount, useSubmitOnce } from '@/lib/use-form-state'

/** What went wrong, in a sentence. */
export function failureText(t: PortalStrings, reason: FailureReason, failed: string): string {
  if (reason === 'not_found') return t.invalid.body
  if (reason === 'rate_limited') return t.rateLimited
  return failed
}

function reasonLabel(t: PortalStrings, reason: UnsubscribeReason): string {
  switch (reason) {
    case 'too_many':
      return t.unsubscribe.reasons.tooMany
    case 'not_relevant':
      return t.unsubscribe.reasons.notRelevant
    case 'never_signed_up':
      return t.unsubscribe.reasons.neverSignedUp
    case 'other':
      return t.unsubscribe.reasons.other
  }
}

export interface UnsubscribeFormProps {
  t: PortalStrings
  token: string
  page: RecipientPage
  /** The unsubscribe that just happened (checked against the page's data), or null. */
  done: UnsubscribeScope | null
  error?: FailureReason
}

/**
 * The unsubscribe page. One form, two submit buttons (`scope`: this topic, or
 * everything), an optional reason. It posts the plain HTML way, so it works
 * without JavaScript; the page answers 303 with the result.
 */
export function UnsubscribeForm({ t, token, page, done, error }: UnsubscribeFormProps) {
  const { pending, onSubmit } = useSubmitOnce()
  const doneRef = useFocusOnMount<HTMLHeadingElement>(done !== null)
  const errorRef = useFocusOnMount<HTMLParagraphElement>(error !== undefined)
  const values = { workspace: page.workspace.name, email: page.email, topic: page.topic?.name ?? '' }
  const preferences = `/preferences/${encodeURIComponent(token)}`

  if (done) {
    return (
      <div className="grid gap-3">
        <h1 ref={doneRef} tabIndex={-1} className="text-xl font-semibold outline-none">
          {done === 'topic' ? fill(t.unsubscribe.doneTopicTitle, values) : t.unsubscribe.doneAllTitle}
        </h1>
        <p className="text-muted-foreground">{fill(done === 'topic' ? t.unsubscribe.doneTopicBody : t.unsubscribe.doneAllBody, values)}</p>
        <p>
          <a className="font-medium underline underline-offset-4" href={preferences}>
            {t.unsubscribe.preferencesLink}
          </a>
        </p>
      </div>
    )
  }

  return (
    <form
      method="post"
      action={`/unsubscribe/${encodeURIComponent(token)}`}
      onSubmit={onSubmit}
      aria-labelledby="unsubscribe-title"
      className="grid gap-6"
    >
      <div className="grid gap-2">
        <h1 id="unsubscribe-title" className="text-xl font-semibold">
          {t.unsubscribe.title}
        </h1>
        <p className="text-muted-foreground">{fill(t.unsubscribe.intro, values)}</p>
        {page.topic ? <p className="text-muted-foreground">{fill(t.unsubscribe.topicIntro, values)}</p> : null}
      </div>

      {error ? (
        <p ref={errorRef} tabIndex={-1} role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm outline-none">
          {failureText(t, error, t.unsubscribe.failed)}
        </p>
      ) : null}

      <fieldset className="grid gap-3">
        <legend className="mb-3 text-sm font-medium">{t.unsubscribe.reasonLegend}</legend>
        {UNSUBSCRIBE_REASONS.map((reason) => (
          <div key={reason} className="flex items-center gap-3">
            <input type="radio" id={`reason-${reason}`} name="reason" value={reason} />
            <Label htmlFor={`reason-${reason}`} className="font-normal">
              {reasonLabel(t, reason)}
            </Label>
          </div>
        ))}
      </fieldset>

      <div className="grid gap-2">
        <Label htmlFor="details">{t.unsubscribe.detailsLabel}</Label>
        <Textarea id="details" name="details" rows={3} maxLength={DETAILS_MAX} autoComplete="off" />
      </div>

      <div className="grid gap-3">
        {page.topic ? (
          <Button type="submit" name="scope" value="topic" aria-disabled={pending || undefined} className="h-auto min-h-10 whitespace-normal">
            {fill(t.unsubscribe.topicButton, values)}
          </Button>
        ) : null}
        <Button
          type="submit"
          name="scope"
          value="all"
          variant={page.topic ? 'outline' : 'default'}
          aria-disabled={pending || undefined}
          className="h-auto min-h-10 whitespace-normal"
        >
          {t.unsubscribe.allButton}
        </Button>
      </div>

      <p role="status" className="min-h-5 text-sm text-muted-foreground">
        {pending ? t.unsubscribe.working : ''}
      </p>

      <p className="text-center text-sm">
        <a className="underline underline-offset-4" href={preferences}>
          {t.unsubscribe.preferencesLink}
        </a>
      </p>
    </form>
  )
}
