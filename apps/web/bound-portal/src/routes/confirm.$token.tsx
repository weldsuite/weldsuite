import { createFileRoute, getRouteApi } from '@tanstack/react-router'
import { ConfirmView } from '@/components/confirm-view'
import { parseConfirmSearch } from '@/lib/search'
import { postConfirm } from '@/lib/server/form-posts'
import { confirmSubscription } from '@/lib/server-fns'

const root = getRouteApi('__root__')

const confirmToken = (token: string) => confirmSubscription({ data: { token } })

/**
 * The double opt-in link. Rendering the page changes nothing: the browser
 * confirms once it has loaded (components/confirm-view.tsx), so a link scanner
 * that only fetches the URL confirms nothing. POST is the no-script button.
 */
export const Route = createFileRoute('/confirm/$token')({
  validateSearch: parseConfirmSearch,
  server: {
    handlers: {
      POST: ({ request, params }) => postConfirm(request, params.token),
    },
  },
  component: ConfirmPage,
})

function ConfirmPage() {
  const page = root.useLoaderData()
  const { token } = Route.useParams()
  const { status } = Route.useSearch()
  return <ConfirmView root={page} token={token} status={status} confirm={confirmToken} />
}
