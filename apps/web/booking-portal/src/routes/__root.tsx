/// <reference types="vite/client" />
import { HeadContent, Outlet, Scripts, createRootRoute } from '@tanstack/react-router'
import { MessageScreen } from '@/components/message-screen'
import { PortalProvider, usePortal } from '@/components/portal-context'
import { getPageData } from '@/lib/page-data'
import appCss from '@/styles.css?url'

export const Route = createRootRoute({
  loader: () => getPageData(),
  staleTime: Infinity,
  head: ({ loaderData }) => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
      { title: loaderData?.strings.meta.title },
      // A booking page's link is for the people it was sent to; a manage link holds a credential.
      { name: 'robots', content: 'noindex, nofollow' },
      { name: 'referrer', content: 'no-referrer' },
    ],
    links: [
      { rel: 'stylesheet', href: appCss },
      { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' },
    ],
  }),
  notFoundComponent: NotFound,
  shellComponent: RootDocument,
  component: Outlet,
})

function RootDocument({ children }: Readonly<{ children: React.ReactNode }>) {
  const data = Route.useLoaderData()
  return (
    <html lang={data.locale} suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        <PortalProvider data={data}>{children}</PortalProvider>
        <Scripts />
      </body>
    </html>
  )
}

function NotFound() {
  const { t } = usePortal()
  return <MessageScreen title={t.errors.notFoundTitle} body={t.errors.notFound} />
}
