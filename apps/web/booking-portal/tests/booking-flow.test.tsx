import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BookingFlow } from '@/components/booking-flow'
import { info } from './fixtures'
import { renderInPortal, t } from './render'

const token = 'dGhpcy1pcy1hLXRva2Vu-_AB'

interface Call {
  url: string
  method: string
  headers: Record<string, string>
  body: unknown
}
let calls: Call[] = []
let createStatus = 201

/** The backend's answers: every weekday offers 09:00 and 09:30 Amsterdam time (08:00 UTC in winter). */
function stubBackend() {
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const headers = (init.headers ?? {}) as Record<string, string>
      calls.push({ url, method: init.method ?? 'GET', headers, body: init.body ? JSON.parse(String(init.body)) : null })
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
      const slots = /\/slots\?date=(\d{4}-\d{2}-\d{2})/.exec(url)
      if (slots) {
        const date = slots[1]
        return json(200, {
          data: [
            { start: `${date}T08:00:00Z`, end: `${date}T08:30:00Z`, available: true },
            { start: `${date}T08:30:00Z`, end: `${date}T09:00:00Z`, available: true },
          ],
        })
      }
      if (url.endsWith('/bookings') && init.method === 'POST') {
        return createStatus === 201
          ? json(201, { data: { bookingId: 'bk_1', manageToken: token, meetingUrl: 'https://meet.example.org/room', emailDelivery: 'sent' } })
          : json(409, { error: { code: 'SLOT_TAKEN', message: 'taken' } })
      }
      return json(404, { error: { code: 'NOT_FOUND', message: 'no' } })
    }),
  )
}

beforeEach(() => {
  createStatus = 201
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-21T09:00:00Z'))
  stubBackend()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function pickFirstTime() {
  fireEvent.click(document.querySelector<HTMLElement>('[data-date="2026-12-23"]')!)
  const list = await screen.findByRole('list')
  fireEvent.click(within(list).getAllByRole('button')[0]!)
}

async function fillAndSubmit() {
  fireEvent.change(await screen.findByLabelText(new RegExp(t.details.nameLabel)), { target: { value: 'Ada Lovelace' } })
  fireEvent.change(screen.getByLabelText(new RegExp(t.details.emailLabel)), { target: { value: 'ada@example.org' } })
  fireEvent.change(screen.getByLabelText(/Company/), { target: { value: 'Acme' } })
  fireEvent.click(screen.getByRole('button', { name: t.details.confirm }))
}

describe('booking a time', () => {
  it('goes from a day to the confirmation, sending the zone and the language', async () => {
    renderInPortal(<BookingFlow workspace="acme" info={info} manage={null} />)
    expect(screen.getByRole('heading', { level: 1, name: 'Intro call' })).toBeTruthy()
    await pickFirstTime()
    await fillAndSubmit()
    expect(await screen.findByRole('heading', { name: t.confirmed.title })).toBeTruthy()
    const create = calls.find((call) => call.method === 'POST')!
    expect(create.url).toBe('/api/pages/acme/intro-call/bookings')
    expect(create.body).toMatchObject({ bookerName: 'Ada Lovelace', bookerEmail: 'ada@example.org', answers: { q1: 'Acme' }, locale: 'en' })
    expect((create.body as { timezone: string }).timezone).toMatch(/\//)
    expect(screen.getByText(t.confirmed.joinMeeting)).toBeTruthy()
  })

  it('shows what is wrong with the form and does not send it', async () => {
    renderInPortal(<BookingFlow workspace="acme" info={info} manage={null} />)
    await pickFirstTime()
    fireEvent.click(await screen.findByRole('button', { name: t.details.confirm }))
    expect(await screen.findByText(t.details.nameRequired)).toBeTruthy()
    expect(screen.getByLabelText(new RegExp(t.details.nameLabel)).getAttribute('aria-invalid')).toBe('true')
    expect(calls.some((call) => call.method === 'POST')).toBe(false)
  })

  it('goes back to the times with a message when the slot was taken', async () => {
    createStatus = 409
    renderInPortal(<BookingFlow workspace="acme" info={info} manage={null} />)
    await pickFirstTime()
    await fillAndSubmit()
    expect((await screen.findByRole('alert')).textContent).toContain(t.notices.slotTakenRefreshed)
    await waitFor(() => expect(document.querySelector('[data-date="2026-12-23"]')).toBeTruthy())
  })

  it('greys the days the page is closed', () => {
    renderInPortal(<BookingFlow workspace="acme" info={info} manage={null} />)
    expect(document.querySelector('[data-date="2026-12-26"]')!.getAttribute('aria-disabled')).toBe('true')
    expect(document.querySelector('[data-date="2026-12-23"]')!.getAttribute('aria-disabled')).toBe('false')
  })
})

describe('a booking opened from its email', () => {
  const view = {
    booking: { id: 'bk_1', status: 'confirmed', startTime: '2026-12-23T08:00:00Z', endTime: '2026-12-23T08:30:00Z', bookerName: 'Ada', guests: [], timezone: null, meetingUrl: null },
    page: { ...info.page, bookable: true },
    workspace: info.workspace,
    host: info.host,
  }

  it('cancels with a reason, sending the token as a bearer header', async () => {
    const link = { bookingId: 'bk_1', token, action: 'cancel' as const }
    renderInPortal(<BookingFlow workspace="acme" info={info} manage={{ kind: 'view', link, view }} />)
    expect(await screen.findByRole('heading', { name: t.cancel.confirmTitle })).toBeTruthy()
    vi.mocked(fetch).mockImplementationOnce(
      async (url, init) => {
        calls.push({ url: String(url), method: init?.method ?? 'GET', headers: (init?.headers ?? {}) as Record<string, string>, body: JSON.parse(String(init?.body)) })
        return new Response(JSON.stringify({ data: { status: 'cancelled', emailDelivery: 'sent' } }), { status: 200 })
      },
    )
    fireEvent.change(screen.getByLabelText(t.cancel.reasonLabel), { target: { value: 'Clash' } })
    fireEvent.click(screen.getByRole('button', { name: t.cancel.yes }))
    expect(await screen.findByRole('heading', { name: t.cancel.title })).toBeTruthy()
    const call = calls.find((c) => c.url.endsWith('/cancel'))!
    expect(call.url).toBe('/api/bookings/acme/bk_1/cancel')
    expect(call.headers.Authorization).toBe(`Bearer ${token}`)
    expect(call.body).toEqual({ reason: 'Clash' })
  })

  it('offers only Cancel when the page takes no more bookings', () => {
    const link = { bookingId: 'bk_1', token, action: 'reschedule' as const }
    const closed = { ...view, page: { ...view.page, bookable: false } }
    renderInPortal(<BookingFlow workspace="acme" info={info} manage={{ kind: 'view', link, view: closed }} />)
    expect(screen.getByRole('heading', { name: t.confirmed.title })).toBeTruthy()
    expect(screen.getByRole('button', { name: t.confirmed.cancel })).toBeTruthy()
    expect(screen.queryByRole('button', { name: t.confirmed.reschedule })).toBeNull()
  })

  it('shows a link that did not open a booking, and one whose booking has started', () => {
    renderInPortal(<BookingFlow workspace="acme" info={info} manage={{ kind: 'invalid' }} />)
    expect(screen.getByRole('heading', { name: t.invalidLink.title })).toBeTruthy()
    cleanup()
    const link = { bookingId: 'bk_1', token, action: null }
    const past = { ...view, booking: { ...view.booking, startTime: '2026-12-20T08:00:00Z', endTime: '2026-12-20T08:30:00Z' } }
    renderInPortal(<BookingFlow workspace="acme" info={info} manage={{ kind: 'view', link, view: past }} />)
    expect(screen.getByRole('heading', { name: t.started.title })).toBeTruthy()
  })
})
