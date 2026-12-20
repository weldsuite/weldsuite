// The files crawlers and AI assistants read before the pages: robots.txt,
// sitemap.xml and llms.txt (https://llmstxt.org), served by the routes
// src/routes/robots[.]txt.ts, sitemap[.]xml.ts and llms[.]txt.ts. One image
// serves every install (docs.weldsuite.eu, a self-hosted docs.<domain>), so
// the URLs in them are built from the origin of the request, not from a host
// baked into the build. A copy of the help site's (apps/web/docs), with the
// API's own introduction: keep the two in step.

import { type NavGroup } from '@/lib/navigation'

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
  navigation: Array<NavGroup>,
): string {
  const paths = [
    ...new Set(
      navigation.flatMap((group) => group.links.map((link) => link.href)),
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
 * The reference's index for language models: what the API is, then one
 * section per navigation group (the guides, then one per app) with a link to
 * each page and its description. A page is listed under its navigation title,
 * which says when a resource is deprecated.
 */
export function llmsTxt(
  origin: string,
  { title, description }: { title: string; description: string },
  navigation: Array<NavGroup>,
  pages: Record<string, PageSummary>,
): string {
  const lines = [
    `# ${oneLine(title)}`,
    '',
    `> ${oneLine(description)}`,
    '',
    'The External API is a REST API with JSON bodies. Every request carries a workspace API key (`wsk_…`, sent as `Authorization: Bearer`) whose `resource:action` scopes decide which endpoints it may call. Lists are cursor-paginated, and every error has the same `{ error: { code, message } }` envelope. Start with the guides; every other page documents one resource: its model, its endpoints and the scopes they need.',
  ]
  for (const group of navigation) {
    if (group.links.length === 0) continue
    lines.push('', `## ${oneLine(group.title)}`, '')
    for (const link of group.links) {
      const summary = pages[link.href]?.description
      const note = summary ? `: ${oneLine(summary)}` : ''
      lines.push(`- [${label(link.title)}](${origin}${link.href})${note}`)
    }
  }
  return `${lines.join('\n')}\n`
}
