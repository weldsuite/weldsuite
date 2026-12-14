import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { isNotFound } from '@tanstack/react-router'
import { describe, expect, it, vi } from 'vitest'

import { navigation } from '../src/lib/navigation'
import { pagePath } from '../src/lib/page-path'
import { loadPage } from '../src/lib/pages'
import { listPages, searchSections } from '../src/mdx/search'

// The pages compile as the build compiles them (vitest.config.ts); their
// components aren't rendered here, so they get none.
vi.mock('../src/mdx/components.ts', () => ({ useMDXComponents: () => ({}) }))

type PageModule = {
  default: unknown
  metadata?: { title?: unknown; description?: unknown }
  heading?: string | null
  sections?: Array<{ id: string; title: string }>
}

const contentDir = fileURLToPath(new URL('../src/content', import.meta.url))
const modules = import.meta.glob<PageModule>('../src/content/**/*.mdx', {
  eager: true,
})
const pages = listPages(contentDir).map(({ file, url }) => {
  const name = file.slice(contentDir.length + 1).replaceAll('\\', '/')
  const page = modules[`../src/content/${name}`]
  if (!page) throw new Error(`${name} was not compiled`)
  return { name, url, source: readFileSync(file, 'utf8'), page }
})
const urls = new Set(pages.map(({ url }) => url))

/** The site paths a page links to: Markdown links, and `href`s in its JSX. */
function internalLinks(source: string): Array<string> {
  const links = [
    ...source.matchAll(/\]\((\/[^)\s]*)\)/g),
    ...source.matchAll(/href="(\/[^"]*)"/g),
  ].map((match) => match[1] ?? '')
  return links
    .filter((href) => !href.startsWith('//'))
    .map((href) => href.split('#')[0] ?? href)
    .filter((path) => path !== '' && !/\.[a-z0-9]+$/i.test(path))
}

describe('pagePath', () => {
  it('maps a file under src/content to its URL', () => {
    expect(pagePath('index.mdx')).toBe('/')
    expect(pagePath('people.mdx')).toBe('/people')
    expect(pagePath('weldbooks/index.mdx')).toBe('/weldbooks')
    expect(pagePath('weldbooks\\invoices.mdx')).toBe('/weldbooks/invoices')
  })
})

describe('the pages', () => {
  it('all compile, each with a title', () => {
    expect(pages.length).toBeGreaterThan(70)
    for (const { name, page } of pages) {
      expect(typeof page.default, name).toBe('function')
      const title = page.metadata?.title ?? page.heading
      expect(typeof title === 'string' && title.length > 0, name).toBe(true)
    }
  })

  it('describe themselves with strings when they give metadata', () => {
    for (const { name, page } of pages) {
      if (!page.metadata) continue
      expect(typeof page.metadata.title, name).toBe('string')
      expect(typeof page.metadata.description, name).toBe('string')
    }
  })

  it('are all in the navigation, and the navigation has no dead links', () => {
    const linked = new Set(
      navigation.flatMap((group) => group.links.map((link) => link.href)),
    )
    expect([...linked].filter((href) => !urls.has(href))).toEqual([])
    expect([...urls].filter((url) => !linked.has(url))).toEqual([])
  })

  it('link only to pages that exist', () => {
    // The pages do link to each other: the check below has links to check.
    expect(
      pages.flatMap(({ source }) => internalLinks(source)).length,
    ).toBeGreaterThan(20)
    const dead = pages.flatMap(({ url, source }) =>
      internalLinks(source)
        .filter((path) => !urls.has(path))
        .map((path) => `${url} → ${path}`),
    )
    expect(dead).toEqual([])
  })

  it('give search the anchors their headings have', () => {
    for (const { name, source, page } of pages) {
      // The home page names its own sections (its h2s are components).
      if (/^export const sections\s*=/m.test(source)) continue
      const hashes = searchSections(source).flatMap(([, hash]) =>
        hash ? [hash] : [],
      )
      expect(hashes, name).toEqual(
        (page.sections ?? []).map((section) => section.id),
      )
    }
  })
})

describe('loadPage', () => {
  it('loads a page as plain data the server can hand to the browser', async () => {
    const page = await loadPage('/people/')
    expect(page.path).toBe('/people')
    expect(page.title).toBe('People')
    expect(page.description).toMatch(/people endpoints/)
    expect(page.sections.length).toBeGreaterThan(3)
    expect(page.sections.some((section) => section.tag === 'POST')).toBe(true)
    expect(JSON.parse(JSON.stringify(page))).toEqual(page)
  })

  it('titles a page without metadata by its heading', async () => {
    const page = await loadPage('/mail-messages')
    expect(page.title).toBe('Mail messages')
    expect(page.description).toBeNull()
  })

  it('is the router’s not-found for a path with no page', async () => {
    const error = await loadPage('/no-such-page').catch(
      (caught: unknown) => caught,
    )
    expect(isNotFound(error)).toBe(true)
  })
})
