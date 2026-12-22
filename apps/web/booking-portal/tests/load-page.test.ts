import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadPage } from '@/lib/load-page'
import { info } from './fixtures'

const link = { bookingId: 'bk_1', token: 'dGhpcy1pcy1hLXRva2Vu-_AB', action: 'cancel' as const }
const view = {
  booking: { id: 'bk_1', status: 'confirmed', startTime: '2026-12-23T08:00:00Z', endTime: '2026-12-23T08:30:00Z', bookerName: 'Ada', guests: [], timezone: null, meetingUrl: null },
  page: { ...info.page, slug: 'renamed', bookable: false },
  workspace: info.workspace,
  host: info.host,
}

type Answer = { status: number; body: unknown }
const ok = (data: unknown): Answer => ({ status: 200, body: { data } })
const error = (status: number, code: string): Answer => ({ status, body: { error: { code, message: code } } })

/** The backend answers the booking and the page lookups with these; returns the paths called. */
function backend({ booking, page }: { booking?: Answer; page: Answer }): string[] {
  const paths: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      paths.push(url)
      const answer = url.startsWith('/api/bookings/') ? booking : page
      if (!answer) throw new Error(`unexpected call to ${url}`)
      return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } })
    }),
  )
  return paths
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('loading a booking page', () => {
  it('opens a manage link from its booking, even when the page was renamed or switched off', async () => {
    const paths = backend({ booking: ok(view), page: error(404, 'NOT_FOUND') })
    const load = await loadPage('acme', 'intro-call', link)
    expect(paths).toEqual(['/api/bookings/acme/bk_1'])
    expect(load.status).toBe('ready')
    if (load.status !== 'ready') return
    expect(load.info.page.slug).toBe('renamed')
    expect(load.manage?.kind === 'view' && load.manage.view.page.bookable).toBe(false)
  })

  it('shows a link that opens no booking on the page it names', async () => {
    backend({ booking: error(401, 'INVALID_TOKEN'), page: ok(info) })
    const load = await loadPage('acme', 'intro-call', link)
    expect(load.status === 'ready' && load.manage).toEqual({ kind: 'invalid' })
  })

  it('says the link is invalid when neither the booking nor the page is there', async () => {
    backend({ booking: error(404, 'NOT_FOUND'), page: error(404, 'NOT_FOUND') })
    expect(await loadPage('acme', 'intro-call', link)).toEqual({ status: 'invalid-link' })
  })

  it('reports another failure of the booking lookup without falling back', async () => {
    const paths = backend({ booking: error(503, 'UNAVAILABLE'), page: ok(info) })
    expect(await loadPage('acme', 'intro-call', link)).toEqual({ status: 'failed', code: 'UNAVAILABLE' })
    expect(paths).toEqual(['/api/bookings/acme/bk_1'])
  })

  it('opens the page itself without a manage link', async () => {
    backend({ page: ok(info) })
    expect(await loadPage('acme', 'intro-call', null)).toEqual({ status: 'ready', info, manage: null })
    backend({ page: error(404, 'NOT_FOUND') })
    expect(await loadPage('acme', 'gone', null)).toEqual({ status: 'failed', code: 'NOT_FOUND' })
  })
})
