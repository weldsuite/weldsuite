import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { navigation } from '../src/lib/navigation'
import { products } from '../src/lib/website'
import { pagePath } from '../src/lib/page-path'
import { compilePage, listPages, searchSections } from '../src/markdoc/plugin'

const contentDir = fileURLToPath(new URL('../src/content', import.meta.url))
const pages = listPages(contentDir).map(({ file, url }) => {
  const source = readFileSync(file, 'utf8')
  return { file, url, source, page: compilePage(source, file) }
})
const urls = new Set(pages.map(({ url }) => url))

/** Every `href` in a compiled page's tree: links, quick links. */
function hrefs(node: unknown): Array<string> {
  if (Array.isArray(node)) return node.flatMap(hrefs)
  if (typeof node !== 'object' || node === null) return []
  const { attributes, children } = node as { attributes?: { href?: unknown }; children?: unknown }
  const own = typeof attributes?.href === 'string' ? [attributes.href] : []
  return [...own, ...hrefs(children ?? [])]
}

describe('pagePath', () => {
  it('maps a file under src/content to its URL', () => {
    expect(pagePath('index.md')).toBe('/')
    expect(pagePath('weldhost/index.md')).toBe('/weldhost')
    expect(pagePath('weldhost/register-domain.md')).toBe('/weldhost/register-domain')
    expect(pagePath('weldbooks\\us\\index.md')).toBe('/weldbooks/us')
  })
})

describe('the help pages', () => {
  it('all compile, each with a title', () => {
    expect(pages.length).toBeGreaterThan(50)
    for (const { file, page } of pages) {
      expect(page.title, file).toBeTruthy()
    }
  })

  it('have one file per URL', () => {
    expect(urls.size).toBe(pages.length)
  })

  it('are all in the navigation, and the navigation has no dead links', () => {
    const linked = new Set(navigation.flatMap((section) => section.links.map((link) => link.href)))
    expect([...linked].filter((href) => !urls.has(href))).toEqual([])
    expect([...urls].filter((url) => !linked.has(url))).toEqual([])
  })

  it('link only to pages that exist', () => {
    const dead = pages.flatMap(({ url, page }) =>
      hrefs(page.content)
        .filter((href) => href.startsWith('/') && !href.startsWith('//'))
        .map((href) => href.split('#')[0] ?? href)
        .filter((path) => !/\.[a-z0-9]+$/i.test(path) && !urls.has(path))
        .map((path) => `${url} → ${path}`),
    )
    expect(dead).toEqual([])
  })

  // Screenshots and videos are committed under public/ (scripts/capture-screenshots.mjs,
  // scripts/record-videos.mjs): a figure must not point at one that was never captured.
  it('show only screenshots and videos that exist', () => {
    const missing = pages.flatMap(({ url, source }) =>
      [...source.matchAll(/{%\s*(?:figure|video)\b[^%]*?%}/g)]
        .flatMap(([tag]) => [...tag.matchAll(/\b(?:src|poster)="([^"]+)"/g)].map(([, src]) => src!))
        .filter((src) => src.startsWith('/') && !existsSync(fileURLToPath(new URL(`../public${src}`, import.meta.url))))
        .map((src) => `${url} → ${src}`),
    )
    expect(missing).toEqual([])
  })

  // Global's hosts were retired (ADR OPS-025): a guide shows the EU install's.
  it('point at no weldsuite.org host', () => {
    const global = pages.filter(({ source }) => /\bweldsuite\.org\b/.test(source)).map(({ url }) => url)
    expect(global).toEqual([])
  })

  it('give headings the ids the table of contents links to', () => {
    const page = pages.find(({ url }) => url === '/weldhost/manage-dns-records')?.page
    expect(page?.tableOfContents.length).toBeGreaterThan(0)
    const ids = new Set<string>()
    const collect = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(collect)
      if (typeof node !== 'object' || node === null) return
      const { name, attributes, children } = node as {
        name?: string
        attributes?: { id?: string }
        children?: unknown
      }
      if (name && /^h[1-6]$/.test(name) && attributes?.id) ids.add(attributes.id)
      collect(children ?? [])
    }
    collect(page?.content)
    for (const section of page?.tableOfContents ?? []) {
      expect(ids, section.title).toContain(section.id)
    }
  })
})

describe('searchSections', () => {
  it('lists the page, then its headings with the text under them', () => {
    const sections = searchSections(
      ['---', 'title: Domains', '---', '', 'Intro.', '', '## Add a record', '', 'Open DNS.', '', '### Details', '', 'More.'].join('\n'),
    )
    expect(sections).toEqual([
      ['Domains', null, ['Intro.']],
      ['Add a record', 'add-a-record', ['Open DNS.', 'Details', 'More.']],
    ])
  })
})

describe('the app logos', () => {
  const file = (path: string) => fileURLToPath(new URL(path, import.meta.url))
  const logo = (app: string) => file(`../public/images/apps/${app}.svg`)

  it('exist for every app in the side navigation and the header', () => {
    const apps = [...navigation.flatMap(({ app }) => app ?? []), ...products.map(({ app }) => app)]
    expect(apps.filter((app) => !existsSync(logo(app)))).toEqual([])
  })

  // Copies: the image build has only this folder. A new logo goes in both places.
  it('are the platform\'s', () => {
    const images = '../../platform/public/assets/images'
    for (const { app } of navigation) {
      // WeldApps has no logo in the platform; its own is the website's.
      if (!app || app === 'weldapps') continue
      const source = file(`${images}/${app}/${app === 'weldflow' ? 'icon-projects' : 'icon'}.svg`)
      expect(readFileSync(logo(app), 'utf8'), app).toBe(readFileSync(source, 'utf8'))
    }
  })
})
