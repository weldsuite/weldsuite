// The search index of every page, as the `virtual:api-docs-search` module
// (src/components/Search.tsx loads it when the dialog opens). Each page gives
// its title, its h2 sections and their paragraphs; the anchors are slugified
// the way src/mdx/rehype.mjs gives the headings their ids.
// `virtual:api-docs-pages` is every page's title and description, for the
// server's llms.txt (src/lib/site-files.ts), so it loads no page to list them.

import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

import { slugifyWithCounter } from '@sindresorhus/slugify'
import { toString } from 'mdast-util-to-string'
import { remark } from 'remark'
import remarkMdx from 'remark-mdx'
import { filter } from 'unist-util-filter'
import { SKIP, visit } from 'unist-util-visit'
import type { Plugin } from 'vite'

import { pagePath } from '../lib/page-path.ts'

/** A page's section: its heading, the heading's anchor (none for the h1) and its paragraphs. */
export type SearchSection = [title: string, hash: string | null, content: Array<string>]

type Estree = { body?: Array<{ expression?: { type?: string } }> }

// `{{ className: 'lead' }}` and the like: annotations, not text.
function isObjectExpression(node: { type: string; data?: unknown }): boolean {
  if (node.type !== 'mdxTextExpression') return false
  const estree = (node.data as { estree?: Estree } | undefined)?.estree
  return estree?.body?.[0]?.expression?.type === 'ObjectExpression'
}

const processor = remark().use(remarkMdx)

/** The sections of one page's MDX source. */
export function searchSections(source: string): Array<SearchSection> {
  const slugify = slugifyWithCounter()
  const sections: Array<SearchSection> = []
  const tree = processor.parse(source)

  visit(tree, (node) => {
    if (node.type === 'heading' || node.type === 'paragraph') {
      const text = filter(node, (child) => !isObjectExpression(child))
      const content = text ? toString(text) : ''
      if (node.type === 'heading' && node.depth <= 2) {
        const hash = node.depth === 1 ? null : slugify(content)
        sections.push([content, hash, []])
      } else {
        sections.at(-1)?.[2].push(content)
      }
      return SKIP
    }
  })

  return sections
}

/** A page's title and description, as `virtual:api-docs-pages` gives them. */
export type PageSummary = { title?: string; description?: string }

type EstreeNode = {
  type?: string
  name?: string
  value?: unknown
  key?: EstreeNode
  init?: EstreeNode
  id?: EstreeNode
  declaration?: EstreeNode
  declarations?: Array<EstreeNode>
  properties?: Array<EstreeNode>
}

/** The object of `export const metadata = { … }` in one ESM statement, if that is what it is. */
function metadataObject(statement: EstreeNode): EstreeNode | undefined {
  if (statement.type !== 'ExportNamedDeclaration') return undefined
  const declarator = statement.declaration?.declarations?.find((one) => one.id?.name === 'metadata')
  return declarator?.init?.type === 'ObjectExpression' ? declarator.init : undefined
}

/** A property's string literal, trimmed, or nothing (a property's value is a node). */
function stringValue(property: EstreeNode): string | undefined {
  const node = property.value as EstreeNode | undefined
  const value = node?.type === 'Literal' ? node.value : undefined
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

/** The string `title` and `description` of a page's `metadata` export, or none. */
function metadataOf(tree: ReturnType<typeof processor.parse>): PageSummary {
  const summary: PageSummary = {}
  visit(tree, 'mdxjsEsm', (node) => {
    const program = (node.data as { estree?: { body?: Array<EstreeNode> } } | undefined)?.estree
    const properties = (program?.body ?? []).flatMap((statement) => metadataObject(statement)?.properties ?? [])
    for (const property of properties) {
      const key = property.key?.name
      const value = stringValue(property)
      if ((key === 'title' || key === 'description') && value) summary[key] = value
    }
  })
  return summary
}

/** The first sentence of a paragraph: up to a full stop followed by a capital. */
function firstSentence(text: string): string {
  const flat = text.replaceAll(/\s+/g, ' ').trim()
  return /^.+?[.!?](?=\s+[A-Z])/.exec(flat)?.[0] ?? flat
}

/**
 * A page's title and description: its `metadata` export, else its h1 and the
 * first sentence of the paragraph under it (the lead).
 */
export function pageSummary(source: string): PageSummary {
  const metadata = metadataOf(processor.parse(source))
  const [title, , paragraphs] = searchSections(source)[0] ?? []
  const lead = paragraphs?.find((paragraph) => paragraph.trim() !== '')
  return {
    title: metadata.title ?? (title?.trim() || undefined),
    description: metadata.description ?? (lead ? firstSentence(lead) : undefined),
  }
}

/** Every page under the content folder, with its URL, in a stable order. */
export function listPages(dir: string): Array<{ file: string; url: string }> {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.mdx'))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ file: join(dir, name), url: pagePath(name) }))
}

const SEARCH_MODULE = 'virtual:api-docs-search'
const RESOLVED_SEARCH_MODULE = `\0${SEARCH_MODULE}`
const PAGES_MODULE = 'virtual:api-docs-pages'
const RESOLVED_PAGES_MODULE = `\0${PAGES_MODULE}`

/** Every page's title and description, by URL. */
export function pagesSummary(dir: string): Record<string, PageSummary> {
  return Object.fromEntries(
    listPages(dir).map(({ file, url }) => [url, pageSummary(readFileSync(file, 'utf8'))]),
  )
}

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
    store: ['title', 'pageTitle'],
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
  }))
}
`
}

export function searchIndex({ contentDir }: { contentDir: string }): Plugin {
  const dir = resolve(contentDir)
  const isPage = (id: string) => {
    const file = resolve(id.split('?')[0] ?? id)
    return file.endsWith('.mdx') && file.startsWith(dir + sep)
  }
  return {
    name: 'api-docs-search',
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
    // A page's text is in the index and the page list too: a change rebuilds both.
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
