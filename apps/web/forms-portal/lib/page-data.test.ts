import { beforeEach, describe, expect, it, vi } from 'vitest'
import { formsPortal } from '@weldsuite/i18n/locales/en/forms-portal'
import type { PublicForm } from '@weldsuite/app-api-client/schemas/weldforms'
import de from './locales/de.json'
import pl from './locales/pl.json'

// The handlers themselves: Start's server-function wrapper needs its runtime.
vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => {
    const builder = { validator: () => builder, handler: <T>(handler: T) => handler }
    return builder
  },
}))

let headers: Record<string, string> = {}
vi.mock('@tanstack/react-start/server', () => ({
  getRequest: () => new Request('https://forms.example.com/', { headers }),
  setResponseHeader: vi.fn(),
}))

const fetchPublicForm = vi.fn()
const fetchHomeForm = vi.fn()
const fetchFormAtPath = vi.fn()
vi.mock('@/lib/server/forms-api', () => ({
  fetchPublicForm: (...args: unknown[]) => fetchPublicForm(...args),
  fetchHomeForm: (...args: unknown[]) => fetchHomeForm(...args),
  fetchFormAtPath: (...args: unknown[]) => fetchFormAtPath(...args),
}))

const { getFormPage, getHomePage, getPageData, getPathPage } = await import('./page-data')

// The mock above returns the handler itself, which the declared type does not know.
type Handler<I, O> = (input: I) => Promise<O>
const pageData = getPageData as unknown as Handler<void, Awaited<ReturnType<typeof getPageData>>>
const formPage = getFormPage as unknown as Handler<{ data: { publicId: string; embed?: string } }, Awaited<ReturnType<typeof getFormPage>>>
const pathPage = getPathPage as unknown as Handler<{ data: { path: string } }, Awaited<ReturnType<typeof getPathPage>>>
const homePage = getHomePage as unknown as Handler<void, Awaited<ReturnType<typeof getHomePage>>>

function form(over: Partial<PublicForm> = {}): PublicForm {
  return {
    allowedEmbedDomains: [],
    respondentMode: 'anyone',
    state: 'open',
    definition: { presentation: { language: 'pl' } },
    ...over,
  } as unknown as PublicForm
}

describe('page data', () => {
  beforeEach(() => {
    headers = {}
    fetchPublicForm.mockReset()
    fetchHomeForm.mockReset()
    fetchFormAtPath.mockReset()
  })

  it("sends the reader's language and only its dictionary", async () => {
    headers = { 'accept-language': 'de-DE,en;q=0.5' }
    expect(await pageData()).toEqual({ locale: 'de', strings: de })
  })

  it('answers an id that cannot be a form as not found, in English without a language', async () => {
    const page = await formPage({ data: { publicId: 'not a form!' } })
    expect(page).toEqual({ kind: 'not_found', locale: 'en', strings: formsPortal })
    expect(fetchPublicForm).not.toHaveBeenCalled()
  })

  it('answers a form forms-api does not know as not found', async () => {
    fetchPublicForm.mockResolvedValue({ ok: false, status: 404 })
    expect((await formPage({ data: { publicId: 'gone' } })).kind).toBe('not_found')
  })

  it("shows a form in the form's own language", async () => {
    headers = { 'accept-language': 'de' }
    fetchPublicForm.mockResolvedValue({ ok: true, form: form() })
    const page = await formPage({ data: { publicId: 'in-polish' } })
    expect(page).toMatchObject({ kind: 'ready', locale: 'pl', strings: pl })
  })

  it('sends a members-only form outside an embed to the members page', async () => {
    fetchPublicForm.mockResolvedValue({ ok: true, form: form({ respondentMode: 'members', membersUrl: 'https://members.example.com/f' }) })
    const page = await formPage({ data: { publicId: 'members' } })
    expect(page).toMatchObject({ kind: 'redirect', href: 'https://members.example.com/f', locale: 'pl' })
  })

  it('shows the landing message where there is no home form', async () => {
    headers = { cookie: 'locale=de' }
    fetchHomeForm.mockResolvedValue(null)
    expect(await homePage()).toEqual({ kind: 'landing', locale: 'de', strings: de })
  })

  it('shows the form at a path of the domain, however it is typed, and asks for it once', async () => {
    fetchFormAtPath.mockResolvedValue('pub-contact')
    fetchPublicForm.mockResolvedValue({ ok: true, form: form() })
    expect((await pathPage({ data: { path: 'Contact' } })).kind).toBe('ready')
    expect((await pathPage({ data: { path: 'contact' } })).kind).toBe('ready')
    expect(fetchFormAtPath).toHaveBeenCalledTimes(1)
    expect(fetchFormAtPath).toHaveBeenCalledWith(expect.any(Request), 'contact')
    expect(fetchPublicForm).toHaveBeenCalledWith(expect.any(Request), 'pub-contact')
  })

  it('answers a path without a form as not found, and never asks for a file name', async () => {
    fetchFormAtPath.mockResolvedValue(null)
    expect((await pathPage({ data: { path: 'nothing' } })).kind).toBe('not_found')
    expect((await pathPage({ data: { path: 'apple-touch-icon.png' } })).kind).toBe('not_found')
    expect(fetchFormAtPath).toHaveBeenCalledTimes(1)
    expect(fetchPublicForm).not.toHaveBeenCalled()
  })
})
