import { createFileRoute } from '@tanstack/react-router'

import { PageContent } from '@/components/PageContent'
import { loadPage, pageHead } from '@/lib/pages'

// The home page: src/content/index.mdx.
export const Route = createFileRoute('/')({
  loader: () => loadPage('/'),
  head: ({ loaderData }) => pageHead(loaderData, { home: true }),
  component: Home,
})

function Home() {
  return <PageContent path={Route.useLoaderData().path} />
}
