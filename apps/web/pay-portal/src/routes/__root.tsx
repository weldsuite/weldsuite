/// <reference types="vite/client" />
import { HeadContent, Outlet, Scripts, createRootRoute } from '@tanstack/react-router'
import { MessageScreen } from '@/components/message-screen'
import { FALLBACK_TEXT } from '@/lib/i18n'
import { getBrowserText } from '@/lib/server-fns'
import { usePageText } from '@/lib/use-page-text'
import appCss from '@/styles.css?url'

export const Route = createRootRoute({
  // The browser's language and its text: what a page without a document (the landing page, a dead link) is written in.
  loader: () => getBrowserText(),
  staleTime: Infinity,
  head: ({ loaderData }) => {
    const { t } = loaderData ?? FALLBACK_TEXT
    return {
      meta: [
        { charSet: 'utf-8' },
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { title: t.home.title },
        { name: 'description', content: t.metaDescription },
        // A link with a token in it must never be indexed, and never leaves the page in a Referer.
        { name: 'robots', content: 'noindex, nofollow' },
        { name: 'referrer', content: 'no-referrer' },
      ],
      links: [{ rel: 'stylesheet', href: appCss }],
    }
  },
  notFoundComponent: NotFound,
  shellComponent: RootDocument,
  component: Outlet,
})

function RootDocument({ children }: Readonly<{ children: React.ReactNode }>) {
  const { locale } = usePageText()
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

function NotFound() {
  const { t } = usePageText()
  return <MessageScreen title={t.home.title} body={t.home.body} />
}
