import { sitemapXml } from '@weldsuite/site-files'
import { pages } from 'virtual:api-docs-pages'
import { describe, expect, it } from 'vitest'

import { navigation } from '../src/lib/navigation'
import { SITE_DESCRIPTION, SITE_TITLE } from '../src/lib/pages'
import { apiLlmsTxt, sitePaths } from '../src/lib/site-files'
import { pageSummary } from '../src/mdx/search'

// The files themselves are @weldsuite/site-files' (its own tests); these
// check what the API docs put in them.
const origin = 'https://docs.example.org'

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

  it('ignores other exports and properties that are not strings', () => {
    const source = [
      "export const sections = [{ title: 'Guides', id: 'guides' }]",
      "export const metadata = { title: `Template`, description: 'Kept.', other: 'Ignored.' }",
      '',
      '# Heading',
      '',
      'The lead.',
    ].join('\n')
    expect(pageSummary(source)).toEqual({
      title: 'Heading',
      description: 'Kept.',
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
    for (const path of sitePaths(navigation)) {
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

describe('the sitemap', () => {
  it('lists every page, the introduction first, on the host that was asked', () => {
    const paths = sitePaths(navigation)
    expect(paths[0]).toBe('/')
    expect(new Set(paths).size).toBe(Object.keys(pages).length)
    const xml = sitemapXml(origin, paths)
    expect(xml).toContain('<loc>https://docs.example.org/</loc>')
    expect(xml).toContain('<loc>https://docs.example.org/people</loc>')
  })
})

describe('llms.txt', () => {
  const text = apiLlmsTxt(origin, navigation, pages)
  const links = [...text.matchAll(/^- \[(.+?)\]\((\S+?)\)(?:: (.+))?$/gm)]

  it('opens with the site name and its summary', () => {
    const [title, blank, summary] = text.split('\n')
    expect(title).toBe(`# ${SITE_TITLE}`)
    expect(blank).toBe('')
    expect(summary).toBe(`> ${SITE_DESCRIPTION}`)
  })

  it('lists every page under its group, by navigation title, with a description', () => {
    expect(links.map((match) => match[2])).toEqual(
      sitePaths(navigation).map((path) => `${origin}${path}`),
    )
    for (const group of navigation) {
      expect(text).toContain(`\n## ${group.title}\n`)
    }
    expect(links.every((match) => match[3])).toBe(true)
    const people = links.find((match) => match[2] === `${origin}/people`)
    expect(people?.[1]).toBe('People')
    expect(people?.[3]).toBe(
      pages['/people']?.description?.replaceAll(/\s+/g, ' '),
    )
    expect(links.find((match) => match[2] === `${origin}/tickets`)?.[1]).toBe(
      'Tickets (deprecated)',
    )
  })
})
