import { createFileRoute } from '@tanstack/react-router'
import { SITE_FILE_CACHE, sitemapXml } from '@weldsuite/site-files'

import { navigation } from '@/lib/navigation'
import { sitePaths } from '@/lib/site-files'

// Every guide's URL on the host the crawler asked.
export const Route = createFileRoute('/sitemap.xml')({
  server: {
    handlers: {
      GET: ({ request }) =>
        new Response(
          sitemapXml(new URL(request.url).origin, sitePaths(navigation)),
          {
            headers: {
              'Content-Type': 'application/xml; charset=utf-8',
              'Cache-Control': SITE_FILE_CACHE,
            },
          },
        ),
    },
  },
})
