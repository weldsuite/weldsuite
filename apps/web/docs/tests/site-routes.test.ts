import { describe, expect, it } from 'vitest'

import { Route as llmsRoute } from '../src/routes/llms[.]txt'
import { Route as robotsRoute } from '../src/routes/robots[.]txt'
import { Route as sitemapRoute } from '../src/routes/sitemap[.]xml'

type Get = (context: { request: Request }) => Response | Promise<Response>

/** A server route's GET handler, called as TanStack Start calls it. */
async function get(route: { options: unknown }, path: string) {
  const { server } = route.options as { server: { handlers: { GET: Get } } }
  return server.handlers.GET({
    request: new Request(`https://help.example.org${path}`),
  })
}

describe('the crawler files', () => {
  it('serve robots.txt on the host that was asked', async () => {
    const response = await get(robotsRoute, '/robots.txt')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe(
      'text/plain; charset=utf-8',
    )
    expect(response.headers.get('cache-control')).toBe('public, max-age=3600')
    expect(await response.text()).toContain(
      'Sitemap: https://help.example.org/sitemap.xml',
    )
  })

  it('serve the sitemap as XML', async () => {
    const response = await get(sitemapRoute, '/sitemap.xml')
    expect(response.headers.get('content-type')).toBe(
      'application/xml; charset=utf-8',
    )
    expect(await response.text()).toContain(
      '<loc>https://help.example.org/weldhost/register-domain</loc>',
    )
  })

  it('serve llms.txt as text', async () => {
    const response = await get(llmsRoute, '/llms.txt')
    expect(response.headers.get('content-type')).toBe(
      'text/plain; charset=utf-8',
    )
    const text = await response.text()
    expect(text.startsWith('# WeldSuite Help\n')).toBe(true)
    expect(text).toContain(
      '](https://help.example.org/weldhost/register-domain)',
    )
  })
})
