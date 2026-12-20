import { createFileRoute } from '@tanstack/react-router'
import { pages } from 'virtual:api-docs-pages'

import { navigation } from '@/lib/navigation'
import { SITE_DESCRIPTION, SITE_TITLE } from '@/lib/pages'
import { llmsTxt, SITE_FILE_CACHE } from '@/lib/site-files'

// The reference's index for language models (https://llmstxt.org): every
// page with its description, by group (src/lib/site-files.ts).
export const Route = createFileRoute('/llms.txt')({
  server: {
    handlers: {
      GET: ({ request }) =>
        new Response(
          llmsTxt(
            new URL(request.url).origin,
            { title: SITE_TITLE, description: SITE_DESCRIPTION },
            navigation,
            pages,
          ),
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
