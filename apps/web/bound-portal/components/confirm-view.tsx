import { Button } from '@weldsuite/ui/components/button'
import { useEffect, useRef, useState } from 'react'
import type { ConfirmResult } from '@/lib/contract'
import { fill, type Localized, type PortalStrings } from '@/lib/i18n'
import type { ConfirmPageStatus } from '@/lib/search'
import type { ConfirmOutcome } from '@/lib/server-fns'
import { RecipientLayout } from './recipient-layout'

export interface ConfirmViewProps {
  /** The browser's language and strings (the root route's), until the confirmation says otherwise. */
  root: Localized
  token: string
  /** The result of the no-script form's post, from the query string. */
  status?: ConfirmPageStatus
  confirm: (token: string) => Promise<ConfirmOutcome>
}

interface Shown {
  t: PortalStrings
  status: ConfirmPageStatus
  result?: ConfirmResult
}

/**
 * The double opt-in page. It confirms from the browser, once the page has
 * loaded: a mail scanner that fetches the link without running scripts
 * confirms nothing. Without JavaScript the reader gets a button (a plain form
 * post) instead.
 */
export function ConfirmView({ root, token, status, confirm }: ConfirmViewProps) {
  const [shown, setShown] = useState<Shown | null>(status ? { t: root.strings, status } : null)
  const [running, setRunning] = useState(false)
  const started = useRef(false)
  const headingRef = useRef<HTMLHeadingElement>(null)

  const run = () => {
    setRunning(true)
    setShown(null)
    confirm(token).then(
      (outcome) =>
        setShown({
          t: outcome.strings,
          status: outcome.result.ok ? outcome.result.data.status : 'failed',
          result: outcome.result.ok ? outcome.result.data : undefined,
        }),
      () => setShown({ t: root.strings, status: 'failed' }),
    )
  }

  useEffect(() => {
    if (status || started.current) return
    started.current = true
    run()
    // Once, on the first render in the browser.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (shown && running) headingRef.current?.focus()
  }, [shown, running])

  if (!shown) {
    const t = root.strings
    return (
      <main className="mx-auto grid min-h-svh max-w-md content-center gap-4 px-4 py-10 text-center">
        <h1 className="text-xl font-semibold">{t.meta.confirmTitle}</h1>
        <p role="status" className="min-h-6 text-muted-foreground">
          {running ? t.confirm.working : ''}
        </p>
        <noscript>
          <form method="post" action={`/confirm/${encodeURIComponent(token)}`} className="grid justify-items-center gap-3">
            <p className="text-muted-foreground">{t.confirm.noScript}</p>
            <Button type="submit">{t.confirm.submit}</Button>
          </form>
        </noscript>
      </main>
    )
  }

  const { t, result } = shown
  const workspace = result?.workspace ?? null
  const heading = (title: string) => (
    <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none">
      {title}
    </h1>
  )

  let content
  if (shown.status === 'confirmed') {
    const topics = result?.topics ?? []
    content = (
      <div className="grid gap-3">
        {heading(t.confirm.confirmedTitle)}
        <p className="text-muted-foreground">{workspace ? fill(t.confirm.confirmedBody, { workspace: workspace.name }) : t.confirm.confirmedGeneric}</p>
        {topics.length > 0 ? (
          <div className="grid gap-1">
            <p className="text-sm font-medium" id="confirm-topics">
              {t.confirm.topicsLabel}
            </p>
            <ul aria-labelledby="confirm-topics" className="list-inside list-disc text-sm">
              {topics.map((topic) => (
                <li key={topic.id}>{topic.name}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    )
  } else if (shown.status === 'expired') {
    content = (
      <div className="grid gap-3">
        {heading(t.confirm.expiredTitle)}
        <p className="text-muted-foreground">{t.confirm.expiredBody}</p>
      </div>
    )
  } else if (shown.status === 'invalid') {
    content = (
      <div className="grid gap-3">
        {heading(t.confirm.invalidTitle)}
        <p className="text-muted-foreground">{t.confirm.invalidBody}</p>
      </div>
    )
  } else {
    content = (
      <div className="grid gap-3">
        {heading(t.error.title)}
        <p className="text-muted-foreground">{t.confirm.failed}</p>
        <Button type="button" variant="outline" className="justify-self-start" onClick={run}>
          {t.error.retry}
        </Button>
      </div>
    )
  }

  if (workspace) return <RecipientLayout workspace={workspace}>{content}</RecipientLayout>
  return <main className="mx-auto grid min-h-svh w-full max-w-md content-center gap-4 px-4 py-10">{content}</main>
}
