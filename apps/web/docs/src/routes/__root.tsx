/// <reference types="vite/client" />
import { createRootRoute, HeadContent, Outlet, Scripts } from '@tanstack/react-router'

import { Layout } from '@/components/Layout'
import { NotFound } from '@/components/NotFound'
import appCss from '@/styles/tailwind.css?url'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'WeldSuite Help' },
      {
        name: 'description',
        content:
          'Step-by-step setup guides for WeldSuite — domains, DNS, email, and more.',
      },
    ],
    links: [
      { rel: 'stylesheet', href: appCss },
      { rel: 'icon', href: '/favicon.ico', sizes: '48x48' },
      { rel: 'icon', href: '/icon.svg', type: 'image/svg+xml' },
    ],
  }),
  shellComponent: RootDocument,
  component: Root,
  notFoundComponent: NotFound,
})

function RootDocument({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="h-full antialiased">
      <head>
        <HeadContent />
      </head>
      <body className="flex min-h-full">
        {children}
        <Scripts />
      </body>
    </html>
  )
}

function Root() {
  return (
    <Layout>
      <Outlet />
    </Layout>
  )
}
