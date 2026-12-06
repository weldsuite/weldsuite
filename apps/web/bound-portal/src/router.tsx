import { createRouter } from '@tanstack/react-router'
import { createIsomorphicFn } from '@tanstack/react-start'
import { getRequestHeader } from '@tanstack/react-start/server'
import { MessageScreen } from '@/components/message-screen'
import { usePageStrings } from '@/lib/use-page-strings'
import { routeTree } from './routeTree.gen'

/**
 * The CSP nonce of the request being rendered (node/server.mjs sets the header
 * on the request it hands to Start, replacing any the reader sent). Start
 * stamps `ssr.nonce` on its inline scripts, module script, preload links and
 * the brand colour's <style>; without it the policy would block hydration.
 * The browser needs none.
 */
const requestNonce = createIsomorphicFn()
  .server(() => getRequestHeader('x-csp-nonce') ?? undefined)
  .client(() => undefined)

function ErrorScreen({ reset }: { reset: () => void }) {
  const t = usePageStrings()
  return (
    <MessageScreen title={t.error.title} body={t.error.body}>
      <button type="button" className="mx-auto underline underline-offset-4" onClick={reset}>
        {t.error.retry}
      </button>
    </MessageScreen>
  )
}

export function getRouter() {
  const nonce = requestNonce()
  return createRouter({
    routeTree,
    ssr: nonce ? { nonce } : undefined,
    scrollRestoration: true,
    // A page is read when it is opened: never in the background on a hover.
    defaultPreload: false,
    defaultErrorComponent: ErrorScreen,
  })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
