import { fileURLToPath } from 'node:url'

import { describe, expect, it, vi } from 'vitest'

import { compilePage, markdocPages } from '../src/markdoc/plugin'

const contentDir = fileURLToPath(new URL('../src/content', import.meta.url))
const page = (name: string) => fileURLToPath(new URL(`../src/content/${name}`, import.meta.url))

// The hooks as Vite calls them; `this` is the little of Vite's context they use.
type Hook = (this: unknown, ...args: Array<unknown>) => unknown
function hook(name: 'resolveId' | 'load' | 'transform' | 'hotUpdate') {
  return markdocPages({ contentDir })[name] as unknown as Hook
}

describe('the Markdoc plugin', () => {
  it('compiles a guide into a module of its page', () => {
    const result = hook('transform').call(
      {},
      '---\ntitle: Domains\ndescription: About domains\n---\n\n## Add one\n\nText.',
      `${page('weldhost/index.md')}?import`,
    ) as { code: string }
    const compiled = JSON.parse(result.code.replace(/^export default /, ''))
    expect(compiled.title).toBe('Domains')
    expect(compiled.description).toBe('About domains')
    expect(compiled.tableOfContents).toEqual([
      expect.objectContaining({ id: 'add-one', title: 'Add one', children: [] }),
    ])
  })

  it('leaves every other file alone', () => {
    const transform = hook('transform')
    expect(transform.call({}, 'export {}', fileURLToPath(new URL('../src/router.tsx', import.meta.url)))).toBeUndefined()
    expect(transform.call({}, '# Notes', fileURLToPath(new URL('../README.md', import.meta.url)))).toBeUndefined()
  })

  it('serves the search index of every guide, watching their files', () => {
    const resolved = hook('resolveId').call({}, 'virtual:docs-search')
    expect(resolved).toBe('\0virtual:docs-search')
    expect(hook('resolveId').call({}, 'react')).toBeUndefined()

    const watched: Array<string> = []
    const code = hook('load').call({ addWatchFile: (file: string) => watched.push(file) }, resolved) as string
    expect(code).toContain("import { Document } from 'flexsearch'")
    expect(code).toContain('"url":"/weldhost/manage-dns-records"')
    expect(watched.length).toBeGreaterThan(50)
    expect(hook('load').call({ addWatchFile: () => undefined }, 'other')).toBeUndefined()
  })

  it('reloads the search index when a guide changes', () => {
    const search = { id: '\0virtual:docs-search' }
    const invalidateModule = vi.fn()
    const context = {
      environment: {
        moduleGraph: {
          getModuleById: (id: string) => (id === search.id ? search : undefined),
          invalidateModule,
        },
      },
    }
    hook('hotUpdate').call(context, { file: page('weldhost/index.md') })
    expect(invalidateModule).toHaveBeenCalledWith(search)

    invalidateModule.mockClear()
    hook('hotUpdate').call(context, { file: fileURLToPath(new URL('../src/router.tsx', import.meta.url)) })
    expect(invalidateModule).not.toHaveBeenCalled()
  })

  it('fails the build on a critical Markdoc error', () => {
    expect(() => compilePage('{% callout type="shout" %}\nHi\n{% /callout %}\n', 'broken.md')).toThrow(
      /Markdoc errors in broken\.md/,
    )
  })

  it('reads a guide without frontmatter', () => {
    const compiled = compilePage('Just text.\n', 'bare.md')
    expect(compiled.title).toBeUndefined()
    expect(compiled.tableOfContents).toEqual([])
  })
})
