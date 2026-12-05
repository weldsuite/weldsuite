import { createFileRoute, notFound } from '@tanstack/react-router'
import { LiveShow } from '@/components/live-show'
import { isJoinCode } from '@/lib/join-code'

/** `/<code>`: what the QR code opens; joins the show and follows it. */
export const Route = createFileRoute('/$code')({
  beforeLoad: ({ params }) => {
    if (!isJoinCode(params.code)) throw notFound()
  },
  component: Live,
})

function Live() {
  const { code } = Route.useParams()
  return <LiveShow code={code} />
}
