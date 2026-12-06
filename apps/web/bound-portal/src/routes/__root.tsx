/// <reference types="vite/client" />
import { HeadContent, Outlet, Scripts, createRootRoute } from '@tanstack/react-router'
import { MessageScreen } from '@/components/message-screen'
import { getRootPage } from '@/lib/server-fns'
import { usePageLocale, usePageStrings } from '@/lib/use-page-strings'
import appCss from '@/styles.css?url'

export const Route = createRootRoute({
  // The browser's language: what a page without a token (the 404, a dead link) is written in.
  loader: () => getRootPage(),
  staleTime: Infinity,
  head: ({ loaderData }) => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      ...(loaderData ? [{ title: loaderData.strings.meta.title }] : []),
      // A link with a token in it must never be indexed, and never leaves the page in a Referer.
      { name: 'robots', content: 'noindex, nofollow' },
      { name: 'referrer', content: 'no-referrer' },
      { name: 'color-scheme', content: 'light' },
    ],
    links: [{ rel: 'stylesheet', href: appCss }],
  }),
  notFoundComponent: NotFound,
  shellComponent: RootDocument,
  component: Outlet,
})

function RootDocument({ children }: Readonly<{ children: React.ReactNode }>) {
  const locale = usePageLocale()
  return (
    <html lang={locale}>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  )
}

/** Unknown paths and the bare domain: a neutral page, nobody's brand on it. */
function NotFound() {
  const t = usePageStrings()
  return <MessageScreen title={t.notFound.title} body={t.notFound.body} />
}
