import { createFileRoute } from '@tanstack/react-router'
import { proxyToMeetApi } from '@/lib/server/proxy'

/**
 * `/api/*`: what the page's JavaScript calls. Forwarded to the backend's
 * `/public/meet/*` (lib/server/proxy.ts); only the routes the page needs are
 * let through.
 */
export const Route = createFileRoute('/api/$')({
  server: {
    handlers: {
      GET: ({ request, params }) => proxyToMeetApi(request, params._splat ?? ''),
      POST: ({ request, params }) => proxyToMeetApi(request, params._splat ?? ''),
    },
  },
})
