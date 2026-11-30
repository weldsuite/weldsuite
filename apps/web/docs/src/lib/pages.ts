import { notFound } from '@tanstack/react-router'

import { pagePath } from '@/lib/page-path'
import type { CompiledPage } from '@/markdoc/plugin'

export type Page = CompiledPage

// Each page is a chunk of its own, compiled by the Markdoc plugin
// (src/markdoc/plugin.ts): a page loads only its own content.
const modules = import.meta.glob<{ default: Page }>('../content/**/*.md')

const pages = new Map(
  Object.entries(modules).map(([file, load]) => [
    pagePath(file.replace(/^\.\.\/content\//, '')),
    load,
  ]),
)

/** The page at a URL path (`/weldhost/register-domain`), or the router's not-found. */
export async function loadPage(path: string): Promise<Page> {
  const normalized = path.length > 1 ? path.replace(/\/+$/, '') : path
  const load = pages.get(normalized)
  if (!load) {
    throw notFound()
  }
  return (await load()).default
}

const SITE_TITLE = 'WeldSuite Help'

/** A page's `<title>` and description. The home page is the site's own title. */
export function pageHead(page: Page | undefined, { home = false } = {}) {
  const title = page?.metaTitle ?? page?.title
  return {
    meta: [
      { title: home || !title ? SITE_TITLE : `${title} - ${SITE_TITLE}` },
      ...(page?.description
        ? [{ name: 'description', content: page.description }]
        : []),
    ],
  }
}
