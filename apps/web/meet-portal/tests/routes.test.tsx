import { cleanup, screen } from '@testing-library/react'
import { isValidElement, type ComponentType, type ReactElement, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getPageData } from '@/lib/page-data'
import { Route as MeetingRoute } from '@/src/routes/$workspaceId.$joinCode'
import { Route as RootRoute } from '@/src/routes/__root'
import { Route as ApiRoute } from '@/src/routes/api.$'
import { Route as IndexRoute } from '@/src/routes/index'
import { Route as RobotsRoute } from '@/src/routes/robots[.]txt'
import { pageData, renderInPortal, t } from './render'

vi.mock('@/lib/page-data', async () => {
  const { pageData: data } = await import('./render')
  return { getPageData: vi.fn(async () => data()) }
})
vi.mock('@/components/meeting-page', () => ({
  MeetingPage: ({ workspaceId, joinCode }: { workspaceId: string; joinCode: string }) => <p>{`meeting ${workspaceId}/${joinCode}`}</p>,
}))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
}))

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

type Handler = (ctx: { request: Request; params: { _splat?: string } }) => Response | Promise<Response>
function handlers(route: { options: unknown }): Record<string, Handler> {
  return (route.options as { server: { handlers: Record<string, Handler> } }).server.handlers
}

function component(route: { options: unknown }, key: 'component' | 'notFoundComponent' | 'shellComponent'): ComponentType<{ children?: ReactNode }> {
  return (route.options as Record<string, ComponentType<{ children?: ReactNode }>>)[key]!
}

describe('the root route', () => {
  it("loads the page's language and text", async () => {
    const loader = (RootRoute.options as unknown as { loader: () => Promise<unknown> }).loader
    expect(await loader()).toEqual(pageData())
    expect(getPageData).toHaveBeenCalled()
  })

  it('titles the page in its language and keeps it out of search engines', () => {
    const head = (RootRoute.options as unknown as { head: (ctx: { loaderData?: unknown }) => { meta: Array<Record<string, string>> } }).head
    const meta = head({ loaderData: pageData() }).meta
    expect(meta).toContainEqual({ title: t.meta.title })
    expect(meta).toContainEqual({ name: 'robots', content: 'noindex, nofollow' })
    expect(meta).toContainEqual({ name: 'referrer', content: 'no-referrer' })
    expect(head({}).meta).toContainEqual({ title: 'WeldMeet' })
  })

  it('writes the document in the language of the request', () => {
    vi.spyOn(RootRoute, 'useLoaderData').mockReturnValue(pageData({ locale: 'nl' }) as never)
    const Shell = component(RootRoute, 'shellComponent') as (props: { children: ReactNode }) => ReactElement<{ lang: string }>
    const html = Shell({ children: 'page' })
    expect(isValidElement(html)).toBe(true)
    expect(html.props.lang).toBe('nl')
  })

  it('says when a page does not exist', () => {
    const NotFound = component(RootRoute, 'notFoundComponent')
    renderInPortal(<NotFound />)
    expect(screen.getByRole('heading', { name: t.errors.notFoundTitle })).toBeTruthy()
  })
})

describe('the pages', () => {
  it('asks for a meeting link on the start page', () => {
    const Home = component(IndexRoute, 'component')
    renderInPortal(<Home />)
    expect(screen.getByRole('heading', { name: t.home.title })).toBeTruthy()
    expect(screen.getByLabelText(t.home.linkLabel)).toBeTruthy()
  })

  it("opens the meeting of the link's workspace and code", () => {
    vi.spyOn(MeetingRoute, 'useParams').mockReturnValue({ workspaceId: 'ws_1', joinCode: 'abc-defg-hij' } as never)
    const Meeting = component(MeetingRoute, 'component')
    renderInPortal(<Meeting />)
    expect(screen.getByText('meeting ws_1/abc-defg-hij')).toBeTruthy()
  })
})

describe('the server routes', () => {
  it("passes the page's calls to the backend, and nothing else", async () => {
    vi.stubEnv('MEET_PORTAL_BACKEND_URL', '')
    const { GET, POST } = handlers(ApiRoute)
    const unknown = await GET!({ request: new Request('https://meet.example.org/api/nope'), params: { _splat: 'nope' } })
    expect(unknown.status).toBe(404)
    const meeting = await GET!({ request: new Request('https://meet.example.org/api/meetings/ws_1/abc'), params: { _splat: 'meetings/ws_1/abc' } })
    expect(meeting.status).toBe(502)
    const root = await POST!({ request: new Request('https://meet.example.org/api', { method: 'POST' }), params: {} })
    expect(root.status).toBe(404)
  })

  it('keeps search engines out', async () => {
    const response = await handlers(RobotsRoute).GET!({ request: new Request('https://meet.example.org/robots.txt'), params: {} })
    expect(await response.text()).toBe('User-agent: *\nDisallow: /\n')
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8')
  })
})
