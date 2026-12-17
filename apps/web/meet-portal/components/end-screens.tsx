import { Button } from '@weldsuite/ui/components/button'
import { CircleSlash, LogOut, VideoOff } from 'lucide-react'
import { MessageScreen } from '@/components/message-screen'
import { usePortal } from '@/components/portal-context'
import type { EndReason, UnavailableReason } from '@/lib/join-state'

const ICON = 'size-10 text-muted-foreground'

/** The meeting cannot be joined from here: not found, members only, cancelled, over, or the page could not load it. */
export function UnavailableScreen({
  reason,
  signInHref,
  onRetry,
}: Readonly<{ reason: UnavailableReason; signInHref: string | null; onRetry: () => void }>) {
  const { t } = usePortal()
  const copy: Record<UnavailableReason, { title: string; body: string }> = {
    notFound: { title: t.errors.notFoundTitle, body: t.errors.notFound },
    workspaceOnly: { title: t.errors.workspaceOnlyTitle, body: t.errors.workspaceOnly },
    cancelled: { title: t.errors.cancelledTitle, body: t.errors.cancelled },
    completed: { title: t.errors.completedTitle, body: t.errors.completed },
    error: { title: t.errors.title, body: t.errors.unreachable },
  }
  const { title, body } = copy[reason]
  return (
    <MessageScreen title={title} body={body} icon={<VideoOff className={ICON} aria-hidden="true" />}>
      {reason === 'error' ? (
        <Button type="button" onClick={onRetry}>
          {t.errors.retry}
        </Button>
      ) : null}
      {reason === 'workspaceOnly' && signInHref ? (
        <Button asChild>
          <a href={signInHref}>{t.landing.signIn}</a>
        </Button>
      ) : null}
    </MessageScreen>
  )
}

/** The guest is out of the meeting: they left, the host ended it or removed them, entry was denied, or the connection was lost. */
export function EndScreen({ reason, onRejoin }: Readonly<{ reason: Exclude<EndReason, 'resolving'>; onRejoin: (() => void) | null }>) {
  const { t } = usePortal()
  const copy: Record<Exclude<EndReason, 'resolving'>, { title: string; body: string | null }> = {
    left: { title: t.ended.leftTitle, body: null },
    hostEnded: { title: t.ended.hostEndedTitle, body: t.ended.hostEnded },
    removed: { title: t.ended.removedTitle, body: t.ended.removed },
    rejected: { title: t.ended.rejectedTitle, body: t.ended.rejected },
    lost: { title: t.ended.lostTitle, body: t.ended.lost },
  }
  const { title, body } = copy[reason]
  const Icon = reason === 'removed' || reason === 'rejected' ? CircleSlash : LogOut
  return (
    <MessageScreen title={title} body={body} icon={<Icon className={ICON} aria-hidden="true" />}>
      {onRejoin ? (
        <Button type="button" onClick={onRejoin}>
          {t.ended.rejoin}
        </Button>
      ) : null}
    </MessageScreen>
  )
}
