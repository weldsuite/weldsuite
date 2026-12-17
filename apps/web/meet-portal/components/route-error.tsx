import { useRouter, type ErrorComponentProps } from '@tanstack/react-router'
import { Button } from '@weldsuite/ui/components/button'
import { MessageScreen } from '@/components/message-screen'
import { usePortal } from '@/components/portal-context'

/** What a page shows when it could not be rendered. The cause stays in the server's logs. */
export function RouteError({ reset }: ErrorComponentProps) {
  const { t } = usePortal()
  const router = useRouter()
  return (
    <MessageScreen title={t.errors.title} body={t.errors.generic}>
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          reset()
          void router.invalidate()
        }}
      >
        {t.errors.retry}
      </Button>
    </MessageScreen>
  )
}
