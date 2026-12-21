import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@weldsuite/ui/components/button'
import { BookingFlow } from '@/components/booking-flow'
import { MessageScreen } from '@/components/message-screen'
import { usePortal } from '@/components/portal-context'
import { getBooking, getPage } from '@/lib/client/api'
import type { PageInfo } from '@/lib/contract'
import { errorMessage } from '@/lib/errors'
import type { ManageStart } from '@/lib/flow'
import { parseManageLink, withoutManageParams, type ManageLink } from '@/lib/manage-link'

type Load =
  | { status: 'loading' }
  | { status: 'failed'; code: string }
  | { status: 'ready'; info: PageInfo; manage: ManageStart | null }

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
      const manageLink = link.current
      setLoad({ status: 'loading' })
      void Promise.all([getPage(workspace, slug), manageLink ? getBooking(workspace, manageLink.bookingId, manageLink.token) : null]).then(([page, booking]) => {
        if (isCancelled()) return
        if (!page.ok) {
          setLoad({ status: 'failed', code: page.code })
          return
        }
        let manage: ManageStart | null = null
        if (manageLink && booking) {
          if (booking.ok) {
            manage = { kind: 'view', link: manageLink, view: booking.data }
          } else if (booking.code === 'INVALID_TOKEN' || booking.code === 'NOT_FOUND') {
            manage = { kind: 'invalid' }
          } else {
            setLoad({ status: 'failed', code: booking.code })
            return
          }
        }
        setLoad({ status: 'ready', info: page.data, manage })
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
