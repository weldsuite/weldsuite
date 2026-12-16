// The help pages' Vite plugin. Every src/content/**/*.md compiles, at build
// time, to a module with its title, description, table of contents and
// Markdoc's render tree (JSON), so neither the server nor the browser parses
// Markdown. `virtual:docs-search` is the search index of every page, built
// from the same files, which the search dialog loads on its first query;
// `virtual:docs-pages` is every page's title and description, for the cards
// that list a section's pages.

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

import Markdoc, { type Node, type RenderableTreeNode } from '@markdoc/markdoc'
import { slugifyWithCounter } from '@sindresorhus/slugify'
import yaml from 'js-yaml'
import { type Plugin } from 'vite'

import { pagePath } from '../lib/page-path.ts'
import { collectSections, type Section } from '../lib/sections.ts'
import { config } from './schema.ts'

/** What a page's module exports (src/lib/pages.ts). */
export type CompiledPage = {
  title?: string
  /** The browser tab's title, when it isn't the page's heading. */
  metaTitle?: string
  description?: string
  tableOfContents: Array<Section>
  content: RenderableTreeNode
}

function frontmatterOf(ast: Node): Record<string, unknown> {
  const source = ast.attributes.frontmatter
  const data = typeof source === 'string' ? yaml.load(source) : null
  return data && typeof data === 'object' ? (data as Record<string, unknown>) : {}
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

/** One page, compiled. A critical Markdoc error (a bad callout type, …) fails the build. */
export function compilePage(source: string, file: string): CompiledPage {
  const ast = Markdoc.parse(source, { file })
  const critical = Markdoc.validate(ast, config).filter(
    (error) => error.error.level === 'critical',
  )
  if (critical.length > 0) {
    const lines = critical.map(
      (error) => `  line ${error.lines[0] ?? '?'}: ${error.error.message}`,
    )
    throw new Error(`Markdoc errors in ${file}:\n${lines.join('\n')}`)
  }
  const frontmatter = frontmatterOf(ast)
  return {
    title: text(frontmatter.title),
    metaTitle: text(frontmatter.metaTitle),
    description: text(frontmatter.description),
    tableOfContents: collectSections(ast.children),
    content: Markdoc.transform(ast, config),
  }
}

function plainText(node: Node): string {
  let str =
    node.type === 'text' && typeof node.attributes.content === 'string'
      ? node.attributes.content
      : ''
  for (const child of node.children) {
    str += plainText(child)
  }
  return str
}

/** A search entry: a section's title, its heading's id (null for the page itself), its text. */
export type SearchSection = [title: string | undefined, hash: string | null, content: Array<string>]

/** A page's sections for search: the page, then each heading up to level 2 with the text under it. */
export function searchSections(source: string): Array<SearchSection> {
  const ast = Markdoc.parse(source)
  const slugify = slugifyWithCounter()
  const sections: Array<SearchSection> = [[text(frontmatterOf(ast).title), null, []]]
  function visit(node: Node) {
    if (node.type === 'heading' || node.type === 'paragraph') {
      const content = plainText(node).trim()
      if (node.type === 'heading' && node.attributes.level <= 2) {
        const hash = (node.attributes.id as string | undefined) ?? slugify(content)
        sections.push([content, hash, []])
      } else {
        sections.at(-1)?.[2].push(content)
      }
    } else {
      for (const child of node.children) {
        visit(child)
      }
    }
  }
  visit(ast)
  return sections
}

/** Every page under `dir`: its file and its URL. */
export function listPages(dir: string): Array<{ file: string; url: string }> {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.md'))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ file: join(dir, name), url: pagePath(name) }))
}

const SEARCH_MODULE = 'virtual:docs-search'
const RESOLVED_SEARCH_MODULE = `\0${SEARCH_MODULE}`

function searchModule(dir: string): string {
  const data = listPages(dir).map(({ file, url }) => ({
    url,
    sections: searchSections(readFileSync(file, 'utf8')),
  }))
  return String.raw`
import { Document } from 'flexsearch'

let sectionIndex = new Document({
  tokenize: 'full',
  document: {
    id: 'url',
    index: 'content',
    store: ['title', 'pageTitle', 'snippet'],
  },
  context: {
    resolution: 9,
    depth: 2,
    bidirectional: true,
  },
})

let data = ${JSON.stringify(data)}

for (let { url, sections } of data) {
  for (let [title, hash, content] of sections) {
    sectionIndex.add({
      url: url + (hash ? '#' + hash : ''),
      title,
      content: [title, ...content].join('\n'),
      pageTitle: hash ? sections[0][0] : undefined,
      snippet: content[0] ? content[0].slice(0, 200) : undefined,
    })
  }
}

export function search(query, options = {}) {
  let result = sectionIndex.search(query, { ...options, enrich: true })
  if (result.length === 0) {
    return []
  }
  return result[0].result.map((item) => ({
    url: item.id,
    title: item.doc.title,
    pageTitle: item.doc.pageTitle,
    snippet: item.doc.snippet,
  }))
}
`
}

const PAGES_MODULE = 'virtual:docs-pages'
const RESOLVED_PAGES_MODULE = `\0${PAGES_MODULE}`

/** Every page's title and description, by URL. */
export function pagesSummary(dir: string): Record<string, { title?: string; description?: string }> {
  return Object.fromEntries(
    listPages(dir).map(({ file, url }) => {
      const frontmatter = frontmatterOf(Markdoc.parse(readFileSync(file, 'utf8')))
      return [url, { title: text(frontmatter.title), description: text(frontmatter.description) }]
    }),
  )
}

export function markdocPages({ contentDir }: { contentDir: string }): Plugin {
  const dir = resolve(contentDir)
  const isPage = (id: string) => {
    const file = resolve(id.split('?')[0] ?? id)
    return file.endsWith('.md') && file.startsWith(dir + sep)
  }
  return {
    name: 'docs-markdoc',
    enforce: 'pre',
    resolveId(id) {
      if (id === SEARCH_MODULE) return RESOLVED_SEARCH_MODULE
      if (id === PAGES_MODULE) return RESOLVED_PAGES_MODULE
      return undefined
    },
    load(id) {
      if (id !== RESOLVED_SEARCH_MODULE && id !== RESOLVED_PAGES_MODULE) return undefined
      for (const { file } of listPages(dir)) {
        this.addWatchFile(file)
      }
      if (id === RESOLVED_PAGES_MODULE) {
        return `export const pages = ${JSON.stringify(pagesSummary(dir))}`
      }
      return searchModule(dir)
    },
    transform(code, id) {
      if (!isPage(id)) return undefined
      const file = resolve(id.split('?')[0] ?? id)
      const page = compilePage(code, relative(dir, file))
      return { code: `export default ${JSON.stringify(page)}`, map: null }
    },
    // A page's text is in the search index and the page list too: a change
    // reloads both.
    hotUpdate({ file }) {
      if (!isPage(file)) return
      for (const id of [RESOLVED_SEARCH_MODULE, RESOLVED_PAGES_MODULE]) {
        const module = this.environment.moduleGraph.getModuleById(id)
        if (module) {
          this.environment.moduleGraph.invalidateModule(module)
        }
      }
    },
  }
}
