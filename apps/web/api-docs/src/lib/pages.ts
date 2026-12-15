import { notFound, useRouterState } from '@tanstack/react-router'
import type { MDXContent } from 'mdx/types'
import { use } from 'react'

import type { Section } from '@/components/SectionProvider'
import { pagePath, trimTrailingSlashes } from '@/lib/page-path'

/** A compiled page (src/mdx/options.mjs adds `sections` and `heading`). */
type PageModule = {
  default: MDXContent
  metadata?: { title?: string; description?: string }
  sections?: Array<Section>
  heading?: string | null
}

/**
 * What a page's route loads. Plain data, so the server can hand it to the
 * browser with the page; the content itself is the page's own chunk.
 */
export type Page = {
  path: string
  title: string | null
  description: string | null
  sections: Array<Section>
}

// Each page is a chunk of its own: a page loads only its own content.
const modules = import.meta.glob<PageModule>('../content/**/*.mdx')

const loaders = new Map(
  Object.entries(modules).map(([file, load]) => [
    pagePath(file.replace(/^\.\.\/content\//, '')),
    load,
  ]),
)

type Loading = Promise<PageModule> & {
  status?: 'pending' | 'fulfilled' | 'rejected'
  value?: PageModule
}

const loading = new Map<string, Loading>()

/**
 * The page's chunk, loaded once. The promise carries its status, so React's
 * `use` reads a loaded page without suspending (after the route's loader
 * waited for it); in the browser's first render, before the chunk is in,
 * the page suspends and keeps the server's HTML until it is.
 */
function pageModule(path: string): Loading | null {
  const cached = loading.get(path)
  if (cached) return cached
  const load = loaders.get(path)
  if (!load) return null
  const promise: Loading = load()
  promise.status = 'pending'
  promise.then(
    (value) => {
      promise.status = 'fulfilled'
      promise.value = value
    },
    () => {
      // A chunk that failed to load (a new deploy, a dropped connection)
      // is asked for again next time.
      promise.status = 'rejected'
      loading.delete(path)
    },
  )
  loading.set(path, promise)
  return promise
}

/** The page at a URL path (`/people`), or the router's not-found. */
export async function loadPage(path: string): Promise<Page> {
  const key = trimTrailingSlashes(path)
  const promise = pageModule(key)
  if (!promise) {
    throw notFound()
  }
  const page = await promise
  return {
    path: key,
    title: page.metadata?.title ?? page.heading ?? null,
    description: page.metadata?.description ?? null,
    sections: (page.sections ?? []).map(({ id, title, tag }) =>
      tag ? { id, title, tag } : { id, title },
    ),
  }
}

/** The content of a page the route has loaded. */
export function usePageContent(path: string): MDXContent {
  const promise = pageModule(path)
  if (!promise) {
    throw notFound()
  }
  // React reads the status the promise carries (see pageModule).
  return use(promise as Promise<PageModule>).default
}

const NO_SECTIONS: Array<Section> = []

/** The h2 sections of the page on screen, for the navigation (none on the not-found page). */
export function usePageSections(): Array<Section> {
  return useRouterState({
    select: (state) => {
      const page = state.matches.at(-1)?.loaderData as Page | undefined
      return page?.sections ?? NO_SECTIONS
    },
  })
}

export const SITE_TITLE = 'WeldSuite API Documentation'
export const SITE_DESCRIPTION =
  'Build integrations with the WeldSuite External API. Access WeldCRM, WeldDesk, WeldFlow, WeldKnow, WeldChat, WeldCalendar, WeldDrive, WeldMail, WeldBound, WeldBooks and more with scope-based API keys.'

/** A page's `<title>` and description. The home page is the site's own title. */
export function pageHead(page: Page | undefined, { home = false } = {}) {
  return {
    meta: [
      { title: home || !page?.title ? SITE_TITLE : `${page.title} - WeldSuite API Docs` },
      { name: 'description', content: page?.description ?? SITE_DESCRIPTION },
    ],
  }
}
