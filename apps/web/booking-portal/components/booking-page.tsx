import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@weldsuite/ui/components/button'
import { BookingFlow } from '@/components/booking-flow'
import { MessageScreen } from '@/components/message-screen'
import { usePortal } from '@/components/portal-context'
import { errorMessage } from '@/lib/errors'
import { loadPage, type Load } from '@/lib/load-page'
import { parseManageLink, withoutManageParams, type ManageLink } from '@/lib/manage-link'

/**
 * A booking page at `/<workspace>/<slug>`. Everything on it happens in the
 * browser, so the server renders the loading screen and the page reads the
 * booking page once it runs.
 *
 * A link from a booking's email carries `?booking=&token=&action=`. The token
 * is a credential: it is read once, taken out of the address bar at once
 * (history.replaceState, so it is in no history entry, bookmark or Referer),
 * and from then on sent as a bearer header.
 */
export function BookingPage({ workspace, slug }: Readonly<{ workspace: string; slug: string }>) {
  const { t, fill } = usePortal()
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  // The link, read once. `undefined` until the first look at the address; kept across retries and the dev double effect.
  const link = useRef<ManageLink | null | undefined>(undefined)

  const start = useCallback(
    (isCancelled: () => boolean) => {
      if (link.current === undefined) {
        const { pathname, search, hash } = window.location
        link.current = parseManageLink(search)
        if (link.current || search.includes('token=')) {
          window.history.replaceState(window.history.state, '', withoutManageParams(pathname, search, hash))
        }
      }
      setLoad({ status: 'loading' })
      void loadPage(workspace, slug, link.current).then((next) => {
        if (!isCancelled()) setLoad(next)
      })
    },
    [workspace, slug],
  )

  useEffect(() => {
    let cancelled = false
    start(() => cancelled)
    return () => {
      cancelled = true
    }
  }, [start])

  const name = load.status === 'ready' ? load.info.page.name : null
  useEffect(() => {
    document.title = name ? fill(t.meta.pageTitle, { name }) : t.meta.title
  }, [name, fill, t])

  if (load.status === 'loading') {
    return (
      <main className="flex min-h-dvh items-center justify-center p-6" aria-busy="true">
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          {t.loading}
        </p>
      </main>
    )
  }
  if (load.status === 'invalid-link') return <MessageScreen title={t.invalidLink.title} body={t.invalidLink.body} />
  if (load.status === 'failed') {
    if (load.code === 'NOT_FOUND') return <MessageScreen title={t.errors.notFoundTitle} body={t.errors.notFound} />
    return (
      <MessageScreen title={t.errors.title} body={errorMessage(t, load.code)}>
        <Button type="button" variant="outline" onClick={() => start(() => false)}>
          {t.errors.retry}
        </Button>
      </MessageScreen>
    )
  }
  return (
    <main className="flex min-h-dvh items-start justify-center p-0 md:items-center md:p-8">
      <BookingFlow workspace={workspace} info={load.info} manage={load.manage} />
    </main>
  )
}
