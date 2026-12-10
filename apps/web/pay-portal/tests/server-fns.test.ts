import { payPortal as en } from '@weldsuite/i18n/locales/en/pay-portal'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import de from '../lib/locales/de.json'
import pl from '../lib/locales/pl.json'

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
  getRequest: () => new Request('https://pay.example.com/', { headers: { 'accept-language': acceptLanguage } }),
  setResponseStatus: (status: number) => setResponseStatus(status),
}))

const getDocument = vi.fn()
vi.mock('../lib/server/backend', () => ({
  getDocument: (...args: unknown[]) => getDocument(...args),
  acceptQuote: vi.fn(),
  createPayment: vi.fn(),
}))
vi.mock('../lib/server/config', () => ({ publicOrigin: () => 'https://pay.example.com' }))

const fns = await import('../lib/server-fns')

// The mock above returns the handler itself, which the declared type does not know.
type Handler = (input?: { data: { token: string } }) => Promise<{ locale: string; t: unknown; result?: unknown }>
const getBrowserText = fns.getBrowserText as unknown as Handler
const loadDocument = fns.loadDocument as unknown as Handler

describe('server functions', () => {
  beforeEach(() => {
    acceptLanguage = ''
    setResponseStatus.mockReset()
  })

  it("gives a page without a document the browser's language and its text", async () => {
    acceptLanguage = 'de-AT'
    expect(await getBrowserText()).toEqual({ locale: 'de', t: de })
  })

  it("shows a document in the document's language", async () => {
    acceptLanguage = 'de'
    getDocument.mockResolvedValue({ ok: true, data: { locale: 'pl' } })
    expect(await loadDocument({ data: { token: 't' } })).toMatchObject({ locale: 'pl', t: pl })
    expect(setResponseStatus).not.toHaveBeenCalled()
  })

  it('answers a link that does not work with 404, in the browser language', async () => {
    getDocument.mockResolvedValue({ ok: false, reason: 'not_found' })
    expect(await loadDocument({ data: { token: 't' } })).toMatchObject({ locale: 'en', t: en })
    expect(setResponseStatus).toHaveBeenCalledWith(404)
  })
})
