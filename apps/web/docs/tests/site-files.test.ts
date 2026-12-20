import { pages } from 'virtual:docs-pages'
import { describe, expect, it } from 'vitest'

import { navigation } from '../src/lib/navigation'
import { llmsTxt, robotsTxt, sitemapXml } from '../src/lib/site-files'

const origin = 'https://help.example.org'
const allPaths = navigation.flatMap((section) =>
  section.links.map((link) => link.href),
)

describe('robots.txt', () => {
  it('lets every crawler in and points at the sitemap on the same host', () => {
    expect(robotsTxt(origin)).toBe(
      'User-agent: *\nAllow: /\n\nSitemap: https://help.example.org/sitemap.xml\n',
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
    expect(locs).toContain('https://help.example.org/')
    expect(locs).toContain('https://help.example.org/weldhost/register-domain')
    expect(
      Object.keys(pages).every((path) => locs.includes(`${origin}${path}`)),
    ).toBe(true)
  })

  it('escapes what XML would read as markup', () => {
    const odd = sitemapXml('https://help.example.org', [
      { title: 'Odd', links: [{ title: 'Odd', href: "/a?b=1&c='2'" }] },
    ])
    expect(odd).toContain(
      '<loc>https://help.example.org/a?b=1&amp;c=&apos;2&apos;</loc>',
    )
  })
})

describe('llms.txt', () => {
  const text = llmsTxt(origin, navigation, pages)
  const links = [...text.matchAll(/^- \[(.+?)\]\((\S+?)\)(?:: (.+))?$/gm)]

  it('opens with the site name and its summary', () => {
    const [title, blank, summary] = text.split('\n')
    expect(title).toBe('# WeldSuite Help')
    expect(blank).toBe('')
    expect(summary).toBe(`> ${pages['/']?.description}`)
  })

  it('lists every guide but the home page under its app, by title and description', () => {
    expect(links.map((match) => match[2])).toEqual(
      allPaths.filter((path) => path !== '/').map((path) => `${origin}${path}`),
    )
    for (const section of navigation.filter(
      (section) => section.title !== 'Help',
    )) {
      expect(text).toContain(`\n## ${section.title}\n`)
    }
    expect(text).not.toContain('## Help\n')
    const crm = links.find((match) => match[2] === `${origin}/weldcrm`)
    expect(crm?.[1]).toBe(pages['/weldcrm']?.title)
    expect(crm?.[3]).toBe(pages['/weldcrm']?.description)
  })

  it('keeps each entry on one line and its label intact', () => {
    const odd = llmsTxt(
      origin,
      [{ title: 'Odd\nsection', links: [{ title: 'Fallback', href: '/odd' }] }],
      {
        '/odd': { title: 'A [bracketed]\ntitle', description: 'Two\n  lines.' },
      },
    )
    expect(odd).toContain('\n## Odd section\n')
    expect(odd).toContain(
      '- [A \\[bracketed\\] title](https://help.example.org/odd): Two lines.\n',
    )
  })

  it('falls back to the navigation title for a page without a summary', () => {
    const bare = llmsTxt(
      origin,
      [{ title: 'Bare', links: [{ title: 'Fallback', href: '/bare' }] }],
      {},
    )
    expect(bare).toContain('- [Fallback](https://help.example.org/bare)\n')
  })
})
