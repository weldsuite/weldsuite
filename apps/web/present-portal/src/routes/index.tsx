import { createFileRoute } from '@tanstack/react-router'
import { JoinForm } from '@/components/join-form'
import { MessageScreen } from '@/components/message-screen'
import { usePortal } from '@/components/portal-context'

/** `/`: the code field. */
export const Route = createFileRoute('/')({
  component: Home,
})

function Home() {
  const { t } = usePortal()
  return (
    <MessageScreen title={t.join.title} body={t.join.body}>
      <div className="mt-3 w-full">
        <JoinForm />
      </div>
    </MessageScreen>
  )
}
