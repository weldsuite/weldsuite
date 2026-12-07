import { useRouter } from '@tanstack/react-router'
import type { FailureReason } from '@/lib/contract'
import type { PortalStrings } from '@/lib/i18n'
import { MessageScreen } from './message-screen'

/** A page whose link did not load: a dead link says so calmly; anything else offers a retry. */
export function PageFailure({ t, reason }: { t: PortalStrings; reason: FailureReason }) {
  const router = useRouter()
  if (reason === 'not_found') return <MessageScreen title={t.invalid.title} body={t.invalid.body} />
  return (
    <MessageScreen title={t.error.title} body={reason === 'rate_limited' ? t.rateLimited : t.error.body}>
      <button type="button" className="mx-auto underline underline-offset-4" onClick={() => void router.invalidate()}>
        {t.error.retry}
      </button>
    </MessageScreen>
  )
}
