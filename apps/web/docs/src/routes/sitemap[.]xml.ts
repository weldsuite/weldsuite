import { createFileRoute } from '@tanstack/react-router'

import { navigation } from '@/lib/navigation'
import { SITE_FILE_CACHE, sitemapXml } from '@/lib/site-files'

// Every guide's URL on the host the crawler asked (src/lib/site-files.ts).
export const Route = createFileRoute('/sitemap.xml')({
  server: {
    handlers: {
      GET: ({ request }) =>
        new Response(sitemapXml(new URL(request.url).origin, navigation), {
          headers: {
            'Content-Type': 'application/xml; charset=utf-8',
            'Cache-Control': SITE_FILE_CACHE,
          },
        }),
    },
  },
})
