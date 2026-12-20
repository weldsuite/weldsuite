/**
 * The files crawlers and AI assistants read before a site's pages:
 * robots.txt, sitemap.xml and llms.txt (https://llmstxt.org). The help site
 * (apps/web/docs) and the API docs (apps/web/api-docs) serve them from server
 * routes. One image of each serves every install (weldsuite.eu, a
 * self-hosted <domain>), so every URL here is built from the origin the
 * request came in on, never from a host baked into a build.
 *
 * Dependency-free: plain strings in, plain strings out.
 */

/** A page in llms.txt: its label, its path on the site and what it is about. */
export type SiteLink = { title: string; href: string; description?: string };

/** A `##` section of llms.txt. */
export type SiteSection = { title: string; links: Array<SiteLink> };

/** What llms.txt says about the site, before its sections. */
export type SiteSummary = {
  /** The `#` heading: the site's name. */
  title: string;
  /** The `>` line: the site in one sentence. */
  summary: string;
  /** A paragraph on what the site covers and how it is laid out. */
  details?: string;
  sections: Array<SiteSection>;
};

/** How long a crawler may keep the files: they change only with a deploy. */
export const SITE_FILE_CACHE = 'public, max-age=3600';

/** Every page is for anyone, crawlers included, starting at the sitemap. */
export function robotsTxt(origin: string): string {
  return `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`;
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

/** The pages at these paths, in this order, once (https://www.sitemaps.org/protocol.html). */
export function sitemapXml(origin: string, paths: Array<string>): string {
  const urls = [...new Set(paths)].map((path) => {
    const loc = escapeXml(origin + path);
    return `  <url><loc>${loc}</loc></url>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    '</urlset>',
    '',
  ].join('\n');
}

/** Text on one line, for a heading, a list item or a link label. */
function oneLine(value: string): string {
  return value.replaceAll(/\s+/g, ' ').trim();
}

/**
 * A link label: `[` and `]` would end it early, and a backslash would escape
 * the character after it (a trailing one, the closing `]`), so all three are
 * escaped.
 */
function label(value: string): string {
  return oneLine(value).replaceAll(/[\\[\]]/g, String.raw`\$&`);
}

/**
 * The site's index for language models: its name and summary, the details,
 * then one section per group of pages, each page a link with its description.
 * Sections without pages are left out.
 */
export function llmsTxt(origin: string, site: SiteSummary): string {
  const lines = [`# ${oneLine(site.title)}`, '', `> ${oneLine(site.summary)}`];
  if (site.details) lines.push('', oneLine(site.details));
  for (const section of site.sections) {
    if (section.links.length === 0) continue;
    lines.push('', `## ${oneLine(section.title)}`, '');
    for (const link of section.links) {
      const note = link.description ? `: ${oneLine(link.description)}` : '';
      lines.push(`- [${label(link.title)}](${origin}${link.href})${note}`);
    }
  }
  return `${lines.join('\n')}\n`;
}
