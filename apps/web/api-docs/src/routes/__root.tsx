/// <reference types="vite/client" />
import { createRootRoute, HeadContent, Outlet, Scripts } from '@tanstack/react-router'

import { Layout } from '@/components/Layout'
import { NotFound } from '@/components/NotFound'
import { VersionProvider } from '@/components/VersionProvider'
import { SITE_DESCRIPTION, SITE_TITLE } from '@/lib/pages'
import { themeScript, ThemeProvider } from '@/lib/theme'
import appCss from '@/styles/tailwind.css?url'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: SITE_TITLE },
      { name: 'description', content: SITE_DESCRIPTION },
    ],
    links: [
      { rel: 'stylesheet', href: appCss },
      { rel: 'icon', href: '/favicon.ico', sizes: '48x48' },
      { rel: 'icon', href: '/icon.svg', type: 'image/svg+xml' },
    ],
    // Light or dark before the first paint (src/lib/theme.tsx).
    scripts: [{ children: themeScript }],
  }),
  shellComponent: RootDocument,
  component: Root,
  notFoundComponent: NotFound,
})

function RootDocument({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // themeScript sets the class and color-scheme before React hydrates.
    <html lang="en" className="h-full" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body className="flex min-h-full bg-white antialiased dark:bg-zinc-900">
        {children}
        <Scripts />
      </body>
    </html>
  )
}

function Root() {
  return (
    <ThemeProvider>
      <VersionProvider>
        <div className="w-full">
          <Layout>
            <Outlet />
          </Layout>
        </div>
      </VersionProvider>
    </ThemeProvider>
  )
}
