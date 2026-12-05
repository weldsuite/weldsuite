import { createFileRoute } from '@tanstack/react-router'
import { PublishedDeck } from '@/components/published-deck'
import { parsePlaySearch, playOptions } from '@/lib/embed-options'

/** `/p/<token>`: a published deck, slide by slide or playing on its own. */
export const Route = createFileRoute('/p/$token')({
  validateSearch: parsePlaySearch,
  component: Published,
})

function Published() {
  const { token } = Route.useParams()
  const search = Route.useSearch()
  return <PublishedDeck token={token} embed={false} options={playOptions(search)} />
}
