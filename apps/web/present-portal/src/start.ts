import { createMiddleware, createStart } from '@tanstack/react-start'
import { frameAncestorsFor, isEmbedPath } from '@/lib/csp'

/**
 * Headers on every response the server renders (pages, server functions,
 * server routes; static assets are served before it runs).
 *
 * Only `/embed/<token>` may be framed, by any site: it is what a published
 * deck's embed code points at. Every other response (the join page, the live
 * view, /api/*, 404s) may not be framed. What an audience member sees is
 * theirs alone, so no shared cache may keep it unless a route says otherwise.
 */
const securityHeaders = createMiddleware().server(async ({ next, request }) => {
  const result = await next()
  const { headers } = result.response
  const { pathname } = new URL(request.url)
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  headers.set('Content-Security-Policy', frameAncestorsFor(pathname))
  // X-Frame-Options has no "anyone" value: the embed route sends none, the rest deny.
  if (isEmbedPath(pathname)) headers.delete('X-Frame-Options')
  else headers.set('X-Frame-Options', 'DENY')
  if (!headers.has('Cache-Control')) headers.set('Cache-Control', 'private, no-store')
  return result
})

export const startInstance = createStart(() => ({
  requestMiddleware: [securityHeaders],
}))
