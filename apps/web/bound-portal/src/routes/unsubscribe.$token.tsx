import { createFileRoute } from '@tanstack/react-router'
import { PageFailure } from '@/components/page-failure'
import { RecipientLayout } from '@/components/recipient-layout'
import { UnsubscribeForm } from '@/components/unsubscribe-form'
import { fill } from '@/lib/i18n'
import { recipientHead } from '@/lib/page-head'
import { confirmedDone, parseUnsubscribeSearch } from '@/lib/search'
import { postUnsubscribe } from '@/lib/server/form-posts'
import { loadRecipientPage } from '@/lib/server-fns'

/**
 * The footer's unsubscribe link (and where List-Unsubscribe's GET lands). The
 * page reads the link on every visit; its form posts back here (POST below),
 * which answers 303 to this page with the result.
 */
export const Route = createFileRoute('/unsubscribe/$token')({
  validateSearch: parseUnsubscribeSearch,
  loader: ({ params }) => loadRecipientPage({ data: { token: params.token, kind: 'unsubscribe' } }),
  staleTime: 0,
  gcTime: 0,
  head: ({ loaderData }) => recipientHead(loaderData, (t, page) => fill(t.meta.unsubscribeTitle, { workspace: page.workspace.name })),
  server: {
    handlers: {
      POST: ({ request, params }) => postUnsubscribe(request, params.token),
    },
  },
  component: UnsubscribePage,
})

function UnsubscribePage() {
  const { result, strings } = Route.useLoaderData()
  const { token } = Route.useParams()
  const search = Route.useSearch()
  if (!result.ok) return <PageFailure t={strings} reason={result.reason} />
  return (
    <RecipientLayout workspace={result.data.workspace}>
      <UnsubscribeForm t={strings} token={token} page={result.data} done={confirmedDone(result.data, search.done)} error={search.error} />
    </RecipientLayout>
  )
}
