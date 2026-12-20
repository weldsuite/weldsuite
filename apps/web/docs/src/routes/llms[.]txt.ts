import { createFileRoute } from '@tanstack/react-router'
import { pages } from 'virtual:docs-pages'

import { navigation } from '@/lib/navigation'
import { llmsTxt, SITE_FILE_CACHE } from '@/lib/site-files'

// The guides' index for language models (https://llmstxt.org): every guide
// with its description, by app (src/lib/site-files.ts).
export const Route = createFileRoute('/llms.txt')({
  server: {
    handlers: {
      GET: ({ request }) =>
        new Response(llmsTxt(new URL(request.url).origin, navigation, pages), {
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': SITE_FILE_CACHE,
          },
        }),
    },
  },
})
