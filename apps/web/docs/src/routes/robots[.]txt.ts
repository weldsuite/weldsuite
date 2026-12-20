import { createFileRoute } from '@tanstack/react-router'
import { robotsTxt, SITE_FILE_CACHE } from '@weldsuite/site-files'

// Every guide is public: crawlers may read them all, starting at the sitemap.
export const Route = createFileRoute('/robots.txt')({
  server: {
    handlers: {
      GET: ({ request }) =>
        new Response(robotsTxt(new URL(request.url).origin), {
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': SITE_FILE_CACHE,
          },
        }),
    },
  },
})
