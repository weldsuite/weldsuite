import { createFileRoute } from '@tanstack/react-router'
import { PageFailure } from '@/components/page-failure'
import { PreferencesForm } from '@/components/preferences-form'
import { RecipientLayout } from '@/components/recipient-layout'
import { fill } from '@/lib/i18n'
import { recipientHead } from '@/lib/page-head'
import { parsePreferencesSearch } from '@/lib/search'
import { postPreferences } from '@/lib/server/form-posts'
import { loadRecipientPage } from '@/lib/server-fns'

/** The email preferences: the topics a person gets, switched on and off together. */
export const Route = createFileRoute('/preferences/$token')({
  validateSearch: parsePreferencesSearch,
  loader: ({ params }) => loadRecipientPage({ data: { token: params.token, kind: 'preferences' } }),
  staleTime: 0,
  gcTime: 0,
  head: ({ loaderData }) => recipientHead(loaderData, (t, page) => fill(t.meta.preferencesTitle, { workspace: page.workspace.name })),
  server: {
    handlers: {
      POST: ({ request, params }) => postPreferences(request, params.token),
    },
  },
  component: PreferencesPage,
})

function PreferencesPage() {
  const { result, strings } = Route.useLoaderData()
  const { token } = Route.useParams()
  const search = Route.useSearch()
  if (!result.ok) return <PageFailure t={strings} reason={result.reason} />
  return (
    <RecipientLayout workspace={result.data.workspace}>
      <PreferencesForm t={strings} token={token} page={result.data} saved={search.saved} error={search.error} />
    </RecipientLayout>
  )
}
