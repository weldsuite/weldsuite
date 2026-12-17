import { createFileRoute } from '@tanstack/react-router'

import { Home as HomePage } from '@/components/Home'
import { loadPage, pageHead } from '@/lib/pages'

// The home page: its hero, cards and lists (src/components/Home.tsx), with
// the title and description of src/content/index.md.
export const Route = createFileRoute('/')({
  loader: () => loadPage('/'),
  head: ({ loaderData }) => pageHead(loaderData, { home: true }),
  component: Home,
})

function Home() {
  return <HomePage description={Route.useLoaderData().description} />
}
