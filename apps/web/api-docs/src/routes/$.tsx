import { createFileRoute } from '@tanstack/react-router'

import { NotFound } from '@/components/NotFound'
import { PageContent } from '@/components/PageContent'
import { loadPage, pageHead } from '@/lib/pages'

// Every other page: src/content/<path>.mdx.
export const Route = createFileRoute('/$')({
  loader: ({ params }) => loadPage(`/${params._splat ?? ''}`),
  head: ({ loaderData }) => pageHead(loaderData),
  component: ApiPage,
  notFoundComponent: NotFound,
})

function ApiPage() {
  const { path } = Route.useLoaderData()
  // A fresh tree per page: its headings register with the navigation anew.
  return <PageContent key={path} path={path} />
}
