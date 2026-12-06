import { Button } from '@weldsuite/ui/components/button'
import { Label } from '@weldsuite/ui/components/label'
import type { FailureReason, RecipientPage } from '@/lib/contract'
import { fill, type PortalStrings } from '@/lib/i18n'
import { allUnsubscribed } from '@/lib/search'
import { useFocusOnMount, useSubmitOnce } from '@/lib/use-form-state'
import { failureText } from './unsubscribe-form'

/**
 * `switch` is the HTML attribute for an on/off checkbox (Safari draws it); React's
 * types do not know it yet, so it is spread in. role="switch" carries the meaning
 * where the attribute is not supported (styles.css draws the control).
 */
const SWITCH: Record<string, string> = { switch: '' }

export interface PreferencesFormProps {
  t: PortalStrings
  token: string
  page: RecipientPage
  saved?: 'topics' | 'all'
  error?: FailureReason
}

/** What the page says after a save; nothing when the post changed nothing it can report. */
function savedMessage(t: PortalStrings, page: RecipientPage, saved: PreferencesFormProps['saved']): string {
  if (saved === 'all' && allUnsubscribed(page)) return t.preferences.unsubscribedAll
  if (saved === 'topics') return t.preferences.saved
  return ''
}

/**
 * The email preferences: one switch per topic, saved together (never on
 * change). Every topic's id goes with the post (`topic`), the switched-on ones
 * as `subscribed`. "Unsubscribe from everything" is a second submit button.
 */
export function PreferencesForm({ t, token, page, saved, error }: PreferencesFormProps) {
  const { pending, onSubmit } = useSubmitOnce()
  const errorRef = useFocusOnMount<HTMLParagraphElement>(error !== undefined)
  const values = { workspace: page.workspace.name, email: page.email }
  const savedText = savedMessage(t, page, saved)
  const savedRef = useFocusOnMount<HTMLParagraphElement>(savedText !== '')

  return (
    <form
      method="post"
      action={`/preferences/${encodeURIComponent(token)}`}
      onSubmit={onSubmit}
      aria-labelledby="preferences-title"
      className="grid gap-6"
    >
      <div className="grid gap-2">
        <h1 id="preferences-title" className="text-xl font-semibold">
          {t.preferences.title}
        </h1>
        <p className="text-muted-foreground">{fill(t.preferences.intro, values)}</p>
      </div>

      {error ? (
        <p ref={errorRef} tabIndex={-1} role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm outline-none">
          {failureText(t, error, t.preferences.failed)}
        </p>
      ) : null}

      {page.topics.length === 0 ? (
        <p className="text-muted-foreground">{t.preferences.empty}</p>
      ) : (
        <fieldset className="grid gap-4">
          <legend className="mb-2 text-sm font-medium">{t.preferences.legend}</legend>
          {page.topics.map((topic, index) => {
            const id = `topic-${index}`
            return (
              <div key={topic.id} className="flex items-start justify-between gap-4">
                <div className="grid gap-1">
                  <Label htmlFor={id}>{topic.name}</Label>
                  {topic.description ? (
                    <p id={`${id}-description`} className="text-sm text-muted-foreground">
                      {topic.description}
                    </p>
                  ) : null}
                </div>
                <input type="hidden" name="topic" value={topic.id} />
                <input
                  {...SWITCH}
                  type="checkbox"
                  role="switch"
                  id={id}
                  name="subscribed"
                  value={topic.id}
                  defaultChecked={topic.subscribed}
                  aria-describedby={topic.description ? `${id}-description` : undefined}
                />
              </div>
            )
          })}
        </fieldset>
      )}

      {page.topics.length > 0 ? (
        <div className="flex flex-wrap gap-3">
          <Button type="submit" aria-disabled={pending || undefined}>
            {t.preferences.save}
          </Button>
          <Button type="submit" name="intent" value="unsubscribe_all" variant="outline" aria-disabled={pending || undefined}>
            {t.preferences.unsubscribeAll}
          </Button>
        </div>
      ) : null}

      <p ref={savedRef} tabIndex={-1} role="status" className="min-h-5 text-sm text-muted-foreground outline-none">
        {pending ? t.preferences.saving : savedText}
      </p>
    </form>
  )
}
