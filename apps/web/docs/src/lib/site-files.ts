// The files crawlers and AI assistants read before the pages: robots.txt,
// sitemap.xml and llms.txt (https://llmstxt.org), served by the routes
// src/routes/robots[.]txt.ts, sitemap[.]xml.ts and llms[.]txt.ts. One image
// serves every install (help.weldsuite.eu, its .org alias, a self-hosted
// help.<domain>), so the URLs in them are built from the origin of the
// request, not from a host baked into the build.

import { type NavSection } from '@/lib/navigation'

export type PageSummary = { title?: string; description?: string }

/** How long a crawler may keep the files: they change only with a deploy. */
export const SITE_FILE_CACHE = 'public, max-age=3600'

/** Every page is for anyone, crawlers included. */
export function robotsTxt(origin: string): string {
  return `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

/** Every page in the navigation, in its order, once (https://www.sitemaps.org/protocol.html). */
export function sitemapXml(
  origin: string,
  navigation: Array<NavSection>,
): string {
  const paths = [
    ...new Set(
      navigation.flatMap((section) => section.links.map((link) => link.href)),
    ),
  ]
  const urls = paths.map(
    (path) => `  <url><loc>${escapeXml(`${origin}${path}`)}</loc></url>`,
  )
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    '</urlset>',
    '',
  ].join('\n')
}

/** Text on one line, for a Markdown list item or link label. */
function oneLine(value: string): string {
  return value.replaceAll(/\s+/g, ' ').trim()
}

/** A link label: `[` and `]` would end it early. */
function label(value: string): string {
  return oneLine(value).replaceAll(/[[\]]/g, '\\$&')
}

/**
 * The site's index for language models: what it is, then one section per app
 * (the navigation's sections) with a link to each guide and its description.
 * The home page is this file's own summary, so it isn't listed.
 */
export function llmsTxt(
  origin: string,
  navigation: Array<NavSection>,
  pages: Record<string, PageSummary>,
): string {
  const lines = [
    '# WeldSuite Help',
    '',
    `> ${oneLine(pages['/']?.description ?? 'Step-by-step guides for every app in WeldSuite.')}`,
    '',
    'WeldSuite is a business platform of apps a workspace installs: CRM, helpdesk, email, chat, meetings, projects, documents, accounting, HR, commerce, AI agents and more. This help site has one guide per task, grouped by app, then the workspace settings and self-hosting.',
  ]
  for (const section of navigation) {
    const links = section.links.filter((link) => link.href !== '/')
    if (links.length === 0) continue
    lines.push('', `## ${oneLine(section.title)}`, '')
    for (const link of links) {
      const page = pages[link.href]
      const title = page?.title ?? link.title
      const description = page?.description
        ? `: ${oneLine(page.description)}`
        : ''
      lines.push(`- [${label(title)}](${origin}${link.href})${description}`)
    }
  }
  return `${lines.join('\n')}\n`
}
