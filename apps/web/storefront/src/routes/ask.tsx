import { createFileRoute } from '@tanstack/react-router'
import { AskPage } from '@/components/ask-page'
import { param } from '@/lib/search'
import { headTags } from '@/lib/seo'
import { getAskPage } from '@/lib/server/loaders/ask'

export const Route = createFileRoute('/ask')({
  validateSearch: (search: Record<string, unknown>) => ({ error: param(search, 'error', 60) }),
  loader: () => getAskPage(),
  head: ({ loaderData }) => headTags(loaderData?.head),
  component: AskPage,
})
