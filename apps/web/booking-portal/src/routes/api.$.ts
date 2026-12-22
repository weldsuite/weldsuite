import { createFileRoute } from '@tanstack/react-router'
import { proxyToBookingApi } from '@/lib/server/proxy'

/**
 * `/api/*`: what the page's JavaScript calls. Forwarded to the backend's
 * `/public/booking/*` (lib/server/proxy.ts); only the routes the page needs
 * are let through.
 */
export const Route = createFileRoute('/api/$')({
  server: {
    handlers: {
      GET: ({ request, params }) => proxyToBookingApi(request, params._splat ?? ''),
      POST: ({ request, params }) => proxyToBookingApi(request, params._splat ?? ''),
    },
  },
})
