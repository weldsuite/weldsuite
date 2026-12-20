// What the API docs' robots.txt, sitemap.xml and llms.txt list, for the
// routes src/routes/robots[.]txt.ts, sitemap[.]xml.ts and llms[.]txt.ts. The
// files themselves are built by @weldsuite/site-files, on the origin the
// request came in on.

import { llmsTxt, type SiteSection } from '@weldsuite/site-files'

import { type NavGroup } from '@/lib/navigation'
import { SITE_DESCRIPTION, SITE_TITLE } from '@/lib/pages'

export type PageSummary = { title?: string; description?: string }

/** Every page in the navigation, in its order: the sitemap's. */
export function sitePaths(navigation: Array<NavGroup>): Array<string> {
  return navigation.flatMap((group) => group.links.map((link) => link.href))
}

/**
 * The pages by navigation group (the guides, then one per app). A page is
 * listed under its navigation title, which says when a resource is
 * deprecated, with its description (src/mdx/search.ts).
 */
export function referenceSections(
  navigation: Array<NavGroup>,
  pages: Record<string, PageSummary>,
): Array<SiteSection> {
  return navigation.map((group) => ({
    title: group.title,
    links: group.links.map((link) => ({
      title: link.title,
      href: link.href,
      description: pages[link.href]?.description,
    })),
  }))
}

/** The API docs' llms.txt, on `origin`. */
export function apiLlmsTxt(
  origin: string,
  navigation: Array<NavGroup>,
  pages: Record<string, PageSummary>,
): string {
  return llmsTxt(origin, {
    title: SITE_TITLE,
    summary: SITE_DESCRIPTION,
    details:
      'The External API is a REST API with JSON bodies. Every request carries a workspace API key (`wsk_…`, sent as `Authorization: Bearer`) whose `resource:action` scopes decide which endpoints it may call. Lists are cursor-paginated, and every error has the same `{ error: { code, message } }` envelope. Start with the guides; every other page documents one resource: its model, its endpoints and the scopes they need.',
    sections: referenceSections(navigation, pages),
  })
}
