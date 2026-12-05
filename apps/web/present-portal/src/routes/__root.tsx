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
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: loaderData?.strings.meta.landingTitle ?? 'WeldSlides' },
      // Shows and shared decks are for the people they were sent to.
      { name: 'robots', content: 'noindex, nofollow' },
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
  const { locale, strings } = Route.useLoaderData()
  return (
    <html lang={locale} suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        <PortalProvider locale={locale} strings={strings}>
          {children}
        </PortalProvider>
        <Scripts />
      </body>
    </html>
  )
}

function NotFound() {
  const { t } = usePortal()
  return <MessageScreen title={t.notFound.title} body={t.notFound.body} />
}
