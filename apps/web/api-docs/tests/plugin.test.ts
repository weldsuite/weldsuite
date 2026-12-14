import { evaluate } from '@mdx-js/mdx'
import { fileURLToPath } from 'node:url'
import * as runtime from 'react/jsx-runtime'
import { describe, expect, it, vi } from 'vitest'

import { mdxOptions } from '../src/mdx/options.mjs'
import { searchIndex } from '../src/mdx/search'

const contentDir = fileURLToPath(new URL('../src/content', import.meta.url))
const page = (name: string) =>
  fileURLToPath(new URL(`../src/content/${name}`, import.meta.url))

// The hooks as Vite calls them; `this` is the little of Vite's context they use.
type Hook = (this: unknown, ...args: Array<unknown>) => unknown
function hook(name: 'resolveId' | 'load' | 'hotUpdate') {
  return searchIndex({ contentDir })[name] as unknown as Hook
}

/** A page compiled with the build's remark, rehype and recma plugins, and its exports. */
async function compile(source: string) {
  return (await evaluate(source, {
    ...runtime,
    ...mdxOptions({ providerImportSource: undefined as never }),
  })) as {
    sections?: Array<Record<string, unknown>>
    heading?: string | null
  }
}

describe('the search plugin', () => {
  it('serves the search index of every page, watching their files', () => {
    const resolved = hook('resolveId').call({}, 'virtual:api-docs-search')
    expect(resolved).toBe('\0virtual:api-docs-search')
    expect(hook('resolveId').call({}, 'react')).toBeUndefined()

    const watched: Array<string> = []
    const code = hook('load').call(
      { addWatchFile: (file: string) => watched.push(file) },
      resolved,
    ) as string
    expect(code).toContain("import { Document } from 'flexsearch'")
    expect(code).toContain('"url":"/people"')
    expect(code).toContain('"url":"/"')
    expect(watched.length).toBeGreaterThan(50)
    expect(
      hook('load').call({ addWatchFile: () => undefined }, 'other'),
    ).toBeUndefined()
  })

  it('reloads the search index when a page changes', () => {
    const search = { id: '\0virtual:api-docs-search' }
    const invalidateModule = vi.fn()
    const context = {
      environment: {
        moduleGraph: {
          getModuleById: (id: string) =>
            id === search.id ? search : undefined,
          invalidateModule,
        },
      },
    }
    hook('hotUpdate').call(context, { file: page('people.mdx') })
    expect(invalidateModule).toHaveBeenCalledWith(search)

    invalidateModule.mockClear()
    hook('hotUpdate').call(context, {
      file: fileURLToPath(new URL('../src/router.tsx', import.meta.url)),
    })
    expect(invalidateModule).not.toHaveBeenCalled()

    // Before the index was ever loaded there is nothing to reload.
    const empty = {
      environment: {
        moduleGraph: { getModuleById: () => undefined, invalidateModule },
      },
    }
    hook('hotUpdate').call(empty, { file: page('people.mdx') })
    expect(invalidateModule).not.toHaveBeenCalled()
  })
})

describe('the MDX plugins', () => {
  it("export a page's heading and its sections, with their tags", async () => {
    const compiled = await compile(
      [
        '# Things',
        '',
        '## Create a thing {{ tag: "POST", label: "/v1/things" }}',
        '',
        '```bash',
        'curl -X POST https://api.weldsuite.eu/v1/things',
        '```',
        '',
        '## The thing model',
      ].join('\n'),
    )
    expect(compiled.heading).toBe('Things')
    expect(compiled.sections).toEqual([
      expect.objectContaining({
        title: 'Create a thing',
        id: 'create-a-thing',
        tag: 'POST',
        label: '/v1/things',
      }),
      expect.objectContaining({
        title: 'The thing model',
        id: 'the-thing-model',
      }),
    ])
  })

  it('keep the sections a page declares itself, and still add its heading', async () => {
    const compiled = await compile(
      [
        "export const sections = [{ title: 'Mine', id: 'mine' }]",
        '',
        '# Own',
        '',
        '## Not listed',
      ].join('\n'),
    )
    expect(compiled.sections).toEqual([{ title: 'Mine', id: 'mine' }])
    expect(compiled.heading).toBe('Own')
  })

  it('give a page without a heading none', async () => {
    const compiled = await compile('Just text.')
    expect(compiled.heading).toBeNull()
    expect(compiled.sections).toEqual([])
  })
})
