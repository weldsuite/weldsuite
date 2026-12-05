import { createFileRoute } from '@tanstack/react-router'
import { PublishedDeck } from '@/components/published-deck'
import { parsePlaySearch, playOptions } from '@/lib/embed-options'

/**
 * `/embed/<token>`: the same deck with minimal chrome, for an iframe on any
 * site (`frame-ancestors *` for this route only, src/start.ts). The embed
 * code's options are `autoplay`, `loop` and `delay` (seconds per slide).
 */
export const Route = createFileRoute('/embed/$token')({
  validateSearch: parsePlaySearch,
  component: Embedded,
})

function Embedded() {
  const { token } = Route.useParams()
  const search = Route.useSearch()
  return <PublishedDeck token={token} embed options={playOptions(search)} />
}
