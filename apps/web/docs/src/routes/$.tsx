import { createFileRoute } from '@tanstack/react-router'

import { DocsLayout } from '@/components/DocsLayout'
import { NotFound } from '@/components/NotFound'
import { loadPage, pageHead } from '@/lib/pages'

// Every other page: src/content/<path>.md or src/content/<path>/index.md.
export const Route = createFileRoute('/$')({
  loader: ({ params }) => loadPage(`/${params._splat ?? ''}`),
  head: ({ loaderData }) => pageHead(loaderData),
  component: GuidePage,
  notFoundComponent: NotFound,
})

function GuidePage() {
  const { _splat } = Route.useParams()
  // A fresh layout per page: its table of contents, dialogs and zoom start over.
  return <DocsLayout key={_splat} page={Route.useLoaderData()} />
}
