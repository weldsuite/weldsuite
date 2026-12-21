import { sitemapXml } from '@weldsuite/site-files'
import { pages } from 'virtual:docs-pages'
import { describe, expect, it } from 'vitest'

import { navigation } from '../src/lib/navigation'
import { guideSections, helpLlmsTxt, sitePaths } from '../src/lib/site-files'

// The files themselves are @weldsuite/site-files' (its own tests); these
// check what the help site puts in them.
const origin = 'https://help.example.org'

describe('the sitemap', () => {
  it('lists every page, the home page first, on the host that was asked', () => {
    const paths = sitePaths(navigation)
    expect(paths[0]).toBe('/')
    expect([...Object.keys(pages)].sort((a, b) => a.localeCompare(b))).toEqual(
      [...new Set(paths)].sort((a, b) => a.localeCompare(b)),
    )
    const xml = sitemapXml(origin, paths)
    expect(xml).toContain('<loc>https://help.example.org/</loc>')
    expect(xml).toContain(
      '<loc>https://help.example.org/weldhost/register-domain</loc>',
    )
  })
})

describe('llms.txt', () => {
  const text = helpLlmsTxt(origin, navigation, pages)
  const links = [...text.matchAll(/^- \[(.+?)\]\((\S+?)\)(?:: (.+))?$/gm)]

  it('opens with the site name and the home page’s description', () => {
    const [title, blank, summary] = text.split('\n')
    expect(title).toBe('# WeldSuite Help')
    expect(blank).toBe('')
    expect(summary).toBe(`> ${pages['/']?.description}`)
  })

  it('lists every guide but the home page under its app, with a description', () => {
    expect(links.map((match) => match[2])).toEqual(
      sitePaths(navigation)
        .filter((path) => path !== '/')
        .map((path) => `${origin}${path}`),
    )
    for (const section of navigation.filter(
      (section) => section.title !== 'Help',
    )) {
      expect(text).toContain(`\n## ${section.title}\n`)
    }
    expect(text).not.toContain('## Help\n')
    expect(links.every((match) => match[3])).toBe(true)
  })

  it('names a guide by its own title, not the navigation’s Overview', () => {
    const crm = links.find((match) => match[2] === `${origin}/weldcrm`)
    expect(crm?.[1]).toBe(pages['/weldcrm']?.title)
    expect(crm?.[3]).toBe(pages['/weldcrm']?.description)
  })

  it('falls back to the navigation title for a page without a summary', () => {
    expect(
      guideSections(
        [{ title: 'Bare', links: [{ title: 'Fallback', href: '/bare' }] }],
        {},
      ),
    ).toEqual([
      {
        title: 'Bare',
        links: [{ title: 'Fallback', href: '/bare', description: undefined }],
      },
    ])
  })
})
