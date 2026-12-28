import { describe, expect, it, vi } from 'vitest'

const getPathPage = vi.fn()
vi.mock('@/lib/page-data', () => ({ getPathPage: (...args: unknown[]) => getPathPage(...args) }))
vi.mock('@/components/form-route', () => ({ FormRoute: () => null }))

const { Route } = await import('../src/routes/$path')

// The route's own options, without the router's types around them.
const options = Route.options as unknown as {
  loaderDeps: (input: { search: unknown }) => { embed?: string }
  loader: (input: { params: { path: string }; deps: { embed?: string } }) => unknown
  head: (input: { loaderData: unknown }) => { meta: Array<Record<string, string>> }
}

describe('/$path', () => {
  it('loads the form at the path, with the embed mode of the address', async () => {
    await options.loader({ params: { path: 'contact' }, deps: options.loaderDeps({ search: { embed: 'popup' } }) })
    expect(getPathPage).toHaveBeenLastCalledWith({ data: { path: 'contact', embed: 'popup' } })
    await options.loader({ params: { path: 'contact' }, deps: options.loaderDeps({ search: { embed: 1 } }) })
    expect(getPathPage).toHaveBeenLastCalledWith({ data: { path: 'contact' } })
  })

  it('names the page after the form and keeps every page out of search engines', () => {
    const form = { title: 'Contact', pageTitle: 'Talk to Acme', definition: null, branding: { workspaceName: 'Acme', logoUrl: null } }
    const { meta } = options.head({ loaderData: { kind: 'ready', form, strings: { meta: { landingTitle: 'WeldForms' } } } })
    expect(meta).toContainEqual({ title: 'Talk to Acme' })
    expect(meta).toContainEqual({ name: 'robots', content: 'noindex, nofollow' })
    expect(options.head({ loaderData: { kind: 'not_found' } }).meta).toEqual([{ name: 'robots', content: 'noindex' }])
  })
})
