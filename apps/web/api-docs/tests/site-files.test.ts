import { pages } from 'virtual:api-docs-pages'
import { describe, expect, it } from 'vitest'

import { navigation } from '../src/lib/navigation'
import { SITE_DESCRIPTION, SITE_TITLE } from '../src/lib/pages'
import { llmsTxt, robotsTxt, sitemapXml } from '../src/lib/site-files'
import { pageSummary } from '../src/mdx/search'

const origin = 'https://docs.example.org'
const allPaths = navigation.flatMap((group) =>
  group.links.map((link) => link.href),
)
const site = { title: SITE_TITLE, description: SITE_DESCRIPTION }

describe('pageSummary', () => {
  it("takes a page's metadata", () => {
    const source = [
      'export const metadata = {',
      "  title: 'People',",
      '  description:',
      "    'The people endpoints.',",
      '}',
      '',
      '# Contacts',
      '',
      'People are contacts. More here.',
    ].join('\n')
    expect(pageSummary(source)).toEqual({
      title: 'People',
      description: 'The people endpoints.',
    })
  })

  it('falls back to the heading and the first sentence of the lead', () => {
    const source = [
      "import { Note } from '@/components/mdx'",
      '',
      '# Mail messages',
      '',
      "A mail message is one email (e.g. a reply) in a `WeldMail` mailbox. Reads require `mail:read`. {{ className: 'lead' }}",
      '',
      '<Note>Not this.</Note>',
    ].join('\n')
    expect(pageSummary(source)).toEqual({
      title: 'Mail messages',
      description:
        'A mail message is one email (e.g. a reply) in a WeldMail mailbox.',
    })
  })

  it('gives a whole one-sentence lead, and nothing for a page with no text', () => {
    expect(pageSummary('# Errors\n\nEvery error has one shape')).toEqual({
      title: 'Errors',
      description: 'Every error has one shape',
    })
    expect(pageSummary('<HeroPattern />')).toEqual({
      title: undefined,
      description: undefined,
    })
  })
})

describe('the page summaries', () => {
  it('describe every page in the navigation', () => {
    for (const path of allPaths) {
      expect(pages[path]?.description, path).toBeTruthy()
    }
    expect(pages['/people']?.description).toMatch(
      /^On this page, we will dive into the people endpoints/,
    )
    expect(pages['/mail-messages']?.description).toBe(
      'A mail message is one email in a WeldMail mailbox, received or sent.',
    )
  })
})

describe('robots.txt', () => {
  it('lets every crawler in and points at the sitemap on the same host', () => {
    expect(robotsTxt(origin)).toBe(
      'User-agent: *\nAllow: /\n\nSitemap: https://docs.example.org/sitemap.xml\n',
    )
  })
})

describe('sitemap.xml', () => {
  const xml = sitemapXml(origin, navigation)
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
    (match) => match[1],
  )

  it('is a sitemap of every page, once, on the host that was asked', () => {
    expect(
      xml.startsWith(
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ),
    ).toBe(true)
    expect(xml.trimEnd().endsWith('</urlset>')).toBe(true)
    expect(locs).toEqual(
      [...new Set(allPaths)].map((path) => `${origin}${path}`),
    )
    expect(locs).toContain('https://docs.example.org/')
    expect(locs).toContain('https://docs.example.org/people')
  })

  it('escapes what XML would read as markup', () => {
    const odd = sitemapXml(origin, [
      { title: 'Odd', links: [{ title: 'Odd', href: '/a?b=1&c=<2>' }] },
    ])
    expect(odd).toContain(
      '<loc>https://docs.example.org/a?b=1&amp;c=&lt;2&gt;</loc>',
    )
  })
})

describe('llms.txt', () => {
  const text = llmsTxt(origin, site, navigation, pages)
  const links = [...text.matchAll(/^- \[(.+?)\]\((\S+?)\)(?:: (.+))?$/gm)]

  it('opens with the site name and its summary', () => {
    const [title, blank, summary] = text.split('\n')
    expect(title).toBe(`# ${SITE_TITLE}`)
    expect(blank).toBe('')
    expect(summary).toBe(`> ${SITE_DESCRIPTION}`)
  })

  it('lists every page under its group, by navigation title and description', () => {
    expect(links.map((match) => match[2])).toEqual(
      allPaths.map((path) => `${origin}${path}`),
    )
    for (const group of navigation) {
      expect(text).toContain(`\n## ${group.title}\n`)
    }
    const people = links.find((match) => match[2] === `${origin}/people`)
    expect(people?.[1]).toBe('People')
    expect(people?.[3]).toBe(
      pages['/people']?.description?.replaceAll(/\s+/g, ' '),
    )
    expect(links.find((match) => match[2] === `${origin}/tickets`)?.[1]).toBe(
      'Tickets (deprecated)',
    )
  })

  it('keeps each entry on one line and its label intact', () => {
    const odd = llmsTxt(
      origin,
      site,
      [{ title: 'Odd', links: [{ title: 'A [b]', href: '/odd' }] }],
      {
        '/odd': { description: 'Two\n  lines.' },
      },
    )
    expect(odd).toContain(
      '- [A \\[b\\]](https://docs.example.org/odd): Two lines.\n',
    )
    const bare = llmsTxt(
      origin,
      site,
      [{ title: 'Bare', links: [{ title: 'Bare', href: '/bare' }] }],
      {},
    )
    expect(bare).toContain('- [Bare](https://docs.example.org/bare)\n')
  })
})
