import { boundPortal as en } from '@weldsuite/i18n/locales/en/bound-portal'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import de from '@/lib/locales/de.json'
import pl from '@/lib/locales/pl.json'

// The handlers themselves: Start's server-function wrapper needs its runtime.
vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => {
    const builder = { validator: () => builder, handler: <T>(handler: T) => handler }
    return builder
  },
}))

let acceptLanguage = ''
const setResponseStatus = vi.fn()
vi.mock('@tanstack/react-start/server', () => ({
  getRequest: () => new Request('https://link.example.com/', { headers: { 'accept-language': acceptLanguage } }),
  setResponseStatus: (status: number) => setResponseStatus(status),
}))

const getPage = vi.fn()
const confirm = vi.fn()
vi.mock('@/lib/server/backend', () => ({
  getPage: (...args: unknown[]) => getPage(...args),
  confirm: (...args: unknown[]) => confirm(...args),
}))

const fns = await import('@/lib/server-fns')

// The mock above returns the handler itself, which the declared type does not know.
type Handler = (input?: { data: { token: string; kind?: string } }) => Promise<{ locale: string; strings: unknown; result?: unknown }>
const getRootPage = fns.getRootPage as unknown as Handler
const loadRecipientPage = fns.loadRecipientPage as unknown as Handler
const confirmSubscription = fns.confirmSubscription as unknown as Handler

describe('server functions', () => {
  beforeEach(() => {
    acceptLanguage = ''
    setResponseStatus.mockReset()
  })

  it("answers a page without a token in the browser's language", async () => {
    acceptLanguage = 'de-CH,de;q=0.9'
    expect(await getRootPage()).toEqual({ locale: 'de', strings: de })
  })

  it("shows a recipient's page in the language of the recipient", async () => {
    acceptLanguage = 'de'
    getPage.mockResolvedValue({ ok: true, data: { locale: 'pl' } })
    const page = await loadRecipientPage({ data: { token: 't', kind: 'unsubscribe' } })
    expect(page).toMatchObject({ locale: 'pl', strings: pl })
    expect(setResponseStatus).not.toHaveBeenCalled()
  })

  it('answers a link that does not work with 404, in the browser language', async () => {
    getPage.mockResolvedValue({ ok: false, reason: 'not_found' })
    const page = await loadRecipientPage({ data: { token: 't', kind: 'preferences' } })
    expect(page).toMatchObject({ locale: 'en', strings: en })
    expect(setResponseStatus).toHaveBeenCalledWith(404)
  })

  it('confirms a subscription in the language of the recipient', async () => {
    confirm.mockResolvedValue({ ok: true, data: { locale: 'de' } })
    expect(await confirmSubscription({ data: { token: 't' } })).toMatchObject({ locale: 'de', strings: de })
  })
})
