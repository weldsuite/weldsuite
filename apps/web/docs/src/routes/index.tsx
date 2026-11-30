import { createFileRoute } from '@tanstack/react-router'

import { DocsLayout } from '@/components/DocsLayout'
import { loadPage, pageHead } from '@/lib/pages'

// The home page: src/content/index.md, under the hero (Layout).
export const Route = createFileRoute('/')({
  loader: () => loadPage('/'),
  head: ({ loaderData }) => pageHead(loaderData, { home: true }),
  component: Home,
})

function Home() {
  return <DocsLayout page={Route.useLoaderData()} />
}
