// The search index of every page, as the `virtual:api-docs-search` module
// (src/components/Search.tsx loads it when the dialog opens). Each page gives
// its title, its h2 sections and their paragraphs; the anchors are slugified
// the way src/mdx/rehype.mjs gives the headings their ids.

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

/** Every page under the content folder, with its URL, in a stable order. */
export function listPages(dir: string): Array<{ file: string; url: string }> {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.mdx'))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ file: join(dir, name), url: pagePath(name) }))
}

const SEARCH_MODULE = 'virtual:api-docs-search'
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
      return id === SEARCH_MODULE ? RESOLVED_SEARCH_MODULE : undefined
    },
    load(id) {
      if (id !== RESOLVED_SEARCH_MODULE) return undefined
      for (const { file } of listPages(dir)) {
        this.addWatchFile(file)
      }
      return searchModule(dir)
    },
    // A page's text is in the index too: a change rebuilds the index.
    hotUpdate({ file }) {
      if (!isPage(file)) return
      const search = this.environment.moduleGraph.getModuleById(RESOLVED_SEARCH_MODULE)
      if (search) {
        this.environment.moduleGraph.invalidateModule(search)
      }
    },
  }
}
