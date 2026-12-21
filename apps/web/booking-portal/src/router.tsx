import { createRouter } from '@tanstack/react-router'
import { createIsomorphicFn } from '@tanstack/react-start'
import { getRequestHeader } from '@tanstack/react-start/server'
import { RouteError } from '@/components/route-error'
import { routeTree } from './routeTree.gen'

/**
 * The CSP nonce of the request being rendered (node/server.mjs sets the header
 * on the request it hands to Start, replacing any the booker sent). Start
 * stamps `ssr.nonce` on its inline scripts, module script and preload links;
 * without it the policy would block hydration. The browser needs none.
 */
const requestNonce = createIsomorphicFn()
  .server(() => getRequestHeader('x-csp-nonce') ?? undefined)
  .client(() => undefined)

export function getRouter() {
  const nonce = requestNonce()
  return createRouter({
    routeTree,
    ssr: nonce ? { nonce } : undefined,
    scrollRestoration: true,
    // A booking page is read when it is opened: never in the background on a hover.
    defaultPreload: false,
    defaultErrorComponent: RouteError,
  })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
