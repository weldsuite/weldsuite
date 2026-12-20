// What the help site's robots.txt, sitemap.xml and llms.txt list, for the
// routes src/routes/robots[.]txt.ts, sitemap[.]xml.ts and llms[.]txt.ts. The
// files themselves are built by @weldsuite/site-files, on the origin the
// request came in on.

import { llmsTxt, type SiteSection } from '@weldsuite/site-files'

import { type NavSection } from '@/lib/navigation'

export type PageSummary = { title?: string; description?: string }

/** Every page in the navigation, in its order: the sitemap's. */
export function sitePaths(navigation: Array<NavSection>): Array<string> {
  return navigation.flatMap((section) => section.links.map((link) => link.href))
}

/**
 * The guides by app (the navigation's sections), each under its own title
 * and description. The home page is llms.txt's own summary, so it isn't listed.
 */
export function guideSections(
  navigation: Array<NavSection>,
  pages: Record<string, PageSummary>,
): Array<SiteSection> {
  return navigation.map((section) => ({
    title: section.title,
    links: section.links
      .filter((link) => link.href !== '/')
      .map((link) => ({
        title: pages[link.href]?.title ?? link.title,
        href: link.href,
        description: pages[link.href]?.description,
      })),
  }))
}

/** The help site's llms.txt, on `origin`. */
export function helpLlmsTxt(
  origin: string,
  navigation: Array<NavSection>,
  pages: Record<string, PageSummary>,
): string {
  return llmsTxt(origin, {
    title: 'WeldSuite Help',
    summary:
      pages['/']?.description ??
      'Step-by-step guides for every app in WeldSuite.',
    details:
      'WeldSuite is a business platform of apps a workspace installs: CRM, helpdesk, email, chat, meetings, projects, documents, accounting, HR, commerce, AI agents and more. This help site has one guide per task, grouped by app, then the workspace settings and self-hosting.',
    sections: guideSections(navigation, pages),
  })
}
