import { createFileRoute } from '@tanstack/react-router'
import { SITE_FILE_CACHE } from '@weldsuite/site-files'
import { pages } from 'virtual:api-docs-pages'

import { navigation } from '@/lib/navigation'
import { apiLlmsTxt } from '@/lib/site-files'

// The reference's index for language models (https://llmstxt.org): every
// page with its description, by group (src/lib/site-files.ts).
export const Route = createFileRoute('/llms.txt')({
  server: {
    handlers: {
      GET: ({ request }) =>
        new Response(
          apiLlmsTxt(new URL(request.url).origin, navigation, pages),
          {
            headers: {
              'Content-Type': 'text/plain; charset=utf-8',
              'Cache-Control': SITE_FILE_CACHE,
            },
          },
        ),
    },
  },
})
