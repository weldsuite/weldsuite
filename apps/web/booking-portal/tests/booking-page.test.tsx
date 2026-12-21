import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BookingPage } from '@/components/booking-page'
import { fill } from '@/lib/i18n'
import { info } from './fixtures'
import { renderInPortal, t } from './render'

const token = 'dGhpcy1pcy1hLXRva2Vu-_AB'
const view = {
  booking: { id: 'bk_1', status: 'confirmed', startTime: '2026-12-23T08:00:00Z', endTime: '2026-12-23T08:30:00Z', bookerName: 'Ada', guests: [], timezone: null, meetingUrl: null },
  page: { ...info.page, bookable: true },
  workspace: info.workspace,
  host: info.host,
}

type Answer = { status: number; body: unknown }
const ok = (data: unknown): Answer => ({ status: 200, body: { data } })
const error = (status: number, code: string): Answer => ({ status, body: { error: { code, message: code } } })

interface Call {
  url: string
  headers: Record<string, string>
}
let calls: Call[] = []

/** The backend answers each lookup with the next of its answers (the last one repeats); slots are always free. */
function backend({ page = [ok(info)], booking = [] }: { page?: Answer[]; booking?: Answer[] }) {
  calls = []
  const queues = { page: [...page], booking: [...booking] }
  const next = (queue: Answer[]) => (queue.length > 1 ? queue.shift()! : queue[0])
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url, headers: (init.headers ?? {}) as Record<string, string> })
      const answer = url.includes('/slots?') ? ok([]) : next(url.startsWith('/api/bookings/') ? queues.booking : queues.page)
      if (!answer) throw new Error(`unexpected call to ${url}`)
      return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } })
    }),
  )
}

function open(address: string) {
  window.history.replaceState(null, '', address)
  renderInPortal(<BookingPage workspace="acme" slug="intro-call" />)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-21T09:00:00Z'))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

describe('the booking page', () => {
  it('shows the page and names the tab after it', async () => {
    backend({})
    open('/acme/intro-call')
    expect(screen.getByRole('status').textContent).toContain(t.loading)
    expect(await screen.findByRole('heading', { level: 1, name: 'Intro call' })).toBeTruthy()
    expect(document.title).toBe(fill(t.meta.pageTitle, { name: 'Intro call' }))
  })

  it('takes a manage link out of the address at once and opens the booking with the token as a header', async () => {
    backend({ booking: [ok(view)] })
    open(`/acme/intro-call?ref=mail&booking=bk_1&token=${token}&action=cancel#top`)
    expect(window.location.search).toBe('?ref=mail')
    expect(window.location.hash).toBe('#top')
    expect(await screen.findByRole('heading', { name: t.cancel.confirmTitle })).toBeTruthy()
    expect(calls[0]).toEqual({ url: '/api/bookings/acme/bk_1', headers: expect.objectContaining({ Authorization: `Bearer ${token}` }) })
  })

  it('also clears a token that is not a valid link', async () => {
    backend({})
    open('/acme/intro-call?token=short')
    expect(window.location.search).toBe('')
    expect(await screen.findByRole('heading', { level: 1, name: 'Intro call' })).toBeTruthy()
  })

  it('offers to try again after a failure, and then shows the page', async () => {
    backend({ page: [error(503, 'UNAVAILABLE'), ok(info)] })
    open('/acme/intro-call')
    expect(await screen.findByRole('heading', { name: t.errors.title })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t.errors.retry }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Intro call' })).toBeTruthy()
  })

  it('says when there is no such page', async () => {
    backend({ page: [error(404, 'NOT_FOUND')] })
    open('/acme/intro-call')
    expect(await screen.findByRole('heading', { name: t.errors.notFoundTitle })).toBeTruthy()
    expect(screen.queryByRole('button', { name: t.errors.retry })).toBeNull()
  })

  it('says a manage link is invalid when neither its booking nor the page is there', async () => {
    backend({ booking: [error(401, 'INVALID_TOKEN')], page: [error(404, 'NOT_FOUND')] })
    open(`/acme/intro-call?booking=bk_1&token=${token}`)
    expect(await screen.findByRole('heading', { name: t.invalidLink.title })).toBeTruthy()
  })
})
