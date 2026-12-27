import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BookingFlow } from '@/components/booking-flow'
import { errorMessage } from '@/lib/errors'
import { fill } from '@/lib/i18n'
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
let createDelivery = 'sent'
/** What the backend answers a cancel or a reschedule with, when set. */
let manageAnswers: Partial<Record<'cancel' | 'reschedule', { status: number; body: unknown }>> = {}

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
          ? json(201, { data: { bookingId: 'bk_1', manageToken: token, meetingUrl: 'https://meet.example.org/room', emailDelivery: createDelivery } })
          : json(409, { error: { code: 'SLOT_TAKEN', message: 'taken' } })
      }
      const manage = /\/(cancel|reschedule)$/.exec(url)?.[1] as 'cancel' | 'reschedule' | undefined
      const answer = manage ? manageAnswers[manage] : undefined
      if (answer) return json(answer.status, answer.body)
      return json(404, { error: { code: 'NOT_FOUND', message: 'no' } })
    }),
  )
}

beforeEach(() => {
  createStatus = 201
  createDelivery = 'sent'
  manageAnswers = {}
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

  it('says only that the email failed when the confirmation did not go out', async () => {
    createDelivery = 'failed'
    renderInPortal(<BookingFlow workspace="acme" info={{ ...info, page: { ...info.page, confirmationMessage: null } }} manage={null} />)
    await pickFirstTime()
    await fillAndSubmit()
    expect(await screen.findByRole('heading', { name: t.confirmed.title })).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain(t.confirmed.emailFailed.replace('{host}', info.host.name))
    expect(screen.queryByText(t.confirmed.defaultMessage.replace('{email}', 'ada@example.org'))).toBeNull()
    expect(screen.queryByText(t.confirmed.manageNote)).toBeNull()
    // The booking can still be changed from this page.
    expect(screen.getByRole('button', { name: t.confirmed.cancel })).toBeTruthy()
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

describe('a booking moved from its email', () => {
  const view = {
    booking: { id: 'bk_1', status: 'confirmed', startTime: '2026-12-23T08:00:00Z', endTime: '2026-12-23T08:30:00Z', bookerName: 'Ada', guests: [], timezone: null, meetingUrl: null },
    page: { ...info.page, bookable: true },
    workspace: info.workspace,
    host: info.host,
  }
  const link = { bookingId: 'bk_1', token, action: 'reschedule' as const }

  /** The free times of the booking's own day: its current time first, shown and not pickable. */
  async function times() {
    const list = await screen.findByRole('list')
    return within(list).getAllByRole('button') as HTMLButtonElement[]
  }

  it('moves the booking once the new time is confirmed, sending the token', async () => {
    manageAnswers.reschedule = { status: 200, body: { data: { bookingId: 'bk_1', manageToken: null, meetingUrl: null, emailDelivery: 'sent' } } }
    renderInPortal(<BookingFlow workspace="acme" info={info} manage={{ kind: 'view', link, view }} />)
    expect(screen.getByRole('heading', { name: t.reschedule.pickNew })).toBeTruthy()
    const [current, other] = await times()
    expect(current!.disabled).toBe(true)
    expect(current!.textContent).toContain(t.slots.current)
    fireEvent.click(other!)
    expect(await screen.findByRole('heading', { name: t.reschedule.confirmTitle })).toBeTruthy()
    // Another time after all, then this one again.
    fireEvent.click(screen.getByRole('button', { name: t.reschedule.back }))
    fireEvent.click((await times())[1]!)
    fireEvent.click(await screen.findByRole('button', { name: t.reschedule.confirm }))
    expect(await screen.findByRole('heading', { name: t.confirmed.rescheduledTitle })).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain(t.notices.rescheduled)
    const call = calls.find((c) => c.url.endsWith('/reschedule'))!
    expect(call.url).toBe('/api/bookings/acme/bk_1/reschedule')
    expect(call.headers.Authorization).toBe(`Bearer ${token}`)
    expect(call.body).toEqual({ startTime: '2026-12-23T08:30:00Z', endTime: '2026-12-23T09:00:00Z' })
    const slots = calls.find((c) => c.url.includes('/slots?'))!
    expect(slots.url).toContain('booking=bk_1')
  })

  it('keeps the current time, and can start moving again from the confirmation', async () => {
    renderInPortal(<BookingFlow workspace="acme" info={info} manage={{ kind: 'view', link, view }} />)
    fireEvent.click(screen.getByRole('button', { name: t.reschedule.keepCurrent }))
    expect(screen.getByRole('heading', { name: t.confirmed.title })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t.confirmed.reschedule }))
    expect(screen.getByRole('heading', { name: t.reschedule.pickNew })).toBeTruthy()
  })

  it.each([
    ['BOOKING_STARTED', 410, t.started.title],
    ['INVALID_TOKEN', 401, t.invalidLink.title],
    ['BOOKING_CANCELLED', 409, t.cancel.title],
  ])('shows where a cancel answered %s leaves the booking', async (code, status, heading) => {
    manageAnswers.cancel = { status, body: { error: { code, message: code } } }
    renderInPortal(<BookingFlow workspace="acme" info={info} manage={{ kind: 'view', link: { ...link, action: 'cancel' }, view }} />)
    fireEvent.click(await screen.findByRole('button', { name: t.cancel.yes }))
    expect(await screen.findByRole('heading', { name: heading })).toBeTruthy()
  })

  it('says so when a cancel failed, and when its email did not go out', async () => {
    manageAnswers.cancel = { status: 503, body: { error: { code: 'UNAVAILABLE', message: 'down' } } }
    renderInPortal(<BookingFlow workspace="acme" info={info} manage={{ kind: 'view', link: { ...link, action: 'cancel' }, view }} />)
    fireEvent.click(await screen.findByRole('button', { name: t.cancel.yes }))
    expect((await screen.findByRole('alert')).textContent).toContain(errorMessage(t, 'UNAVAILABLE'))
    manageAnswers.cancel = { status: 200, body: { data: { status: 'cancelled', emailDelivery: 'failed' } } }
    fireEvent.click(screen.getByRole('button', { name: t.cancel.yes }))
    expect(await screen.findByRole('heading', { name: t.cancel.title })).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain(t.cancel.emailFailed)
  })
})

describe('the guests of a booking', () => {
  it('adds guests by button or Enter, refuses bad and repeated ones, and sends the rest', async () => {
    renderInPortal(<BookingFlow workspace="acme" info={info} manage={null} />)
    await pickFirstTime()
    const input = await screen.findByPlaceholderText(t.details.guestPlaceholder)
    fireEvent.change(input, { target: { value: 'not-an-email' } })
    fireEvent.click(screen.getByRole('button', { name: t.details.addGuest }))
    expect(screen.getByText(t.details.guestInvalid)).toBeTruthy()
    // Typing clears the message.
    fireEvent.change(input, { target: { value: 'bo@example.org' } })
    expect(screen.queryByText(t.details.guestInvalid)).toBeNull()
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.change(input, { target: { value: 'BO@example.org' } })
    fireEvent.click(screen.getByRole('button', { name: t.details.addGuest }))
    expect(screen.getByText(t.details.guestDuplicate)).toBeTruthy()
    fireEvent.change(input, { target: { value: 'cy@example.org' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    const added = screen.getByRole('list', { name: t.details.guestsAdded })
    expect(within(added).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['bo@example.org', 'cy@example.org'])
    fireEvent.click(screen.getByRole('button', { name: fill(t.details.removeGuest, { email: 'bo@example.org' }) }))
    await fillAndSubmit()
    expect(await screen.findByRole('heading', { name: t.confirmed.title })).toBeTruthy()
    const create = calls.find((call) => call.method === 'POST')!
    expect((create.body as { guests: unknown }).guests).toEqual([{ email: 'cy@example.org' }])
  })

  it('announces an error that appears as the booker leaves a field', async () => {
    renderInPortal(<BookingFlow workspace="acme" info={info} manage={null} />)
    await pickFirstTime()
    fireEvent.blur(await screen.findByLabelText(new RegExp(t.details.nameLabel)))
    await waitFor(() => expect(document.body.textContent).toContain(`${t.details.errorLabel}: ${t.details.nameRequired}`), { timeout: 2000 })
  })
})
