import { createFileRoute } from '@tanstack/react-router'
import { proxyToPresentApi } from '@/lib/server/proxy'

/**
 * `/api/*`: what the page's JavaScript calls. Forwarded to the backend's
 * `/public/present/*` (lib/server/proxy.ts); only the routes the pages need
 * are let through.
 */
export const Route = createFileRoute('/api/$')({
  server: {
    handlers: {
      GET: ({ request, params }) => proxyToPresentApi(request, params._splat ?? ''),
      POST: ({ request, params }) => proxyToPresentApi(request, params._splat ?? ''),
    },
  },
})
