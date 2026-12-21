import { createFileRoute } from '@tanstack/react-router'
import { BookingPage } from '@/components/booking-page'

/**
 * A booking page, the link a workspace shares: `/<workspace>/<slug>`. A link
 * from a booking's email adds `?booking=&token=&action=` (components/booking-page.tsx).
 */
export const Route = createFileRoute('/$workspace/$slug')({
  component: BookingRoute,
})

function BookingRoute() {
  const { workspace, slug } = Route.useParams()
  return <BookingPage key={`${workspace}/${slug}`} workspace={workspace} slug={slug} />
}
