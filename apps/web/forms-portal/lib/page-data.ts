import { createServerFn } from '@tanstack/react-start'
import { getRequest, setResponseHeader } from '@tanstack/react-start/server'
import { isEmbedMode, type EmbedMode } from '@weldsuite/forms-embed/protocol'
import type { PublicForm } from '@weldsuite/app-api-client/schemas/weldforms'
import { frameAncestors } from '@/lib/csp'
import type { Locale, PortalStrings } from '@/lib/i18n'
import { dictionaryFor, localeFromRequest } from '@/lib/server/dictionaries'
import { formCacheKey, requestHost } from '@/lib/host'
import { fetchFormAtPath, fetchHomeForm, fetchPublicForm } from '@/lib/server/forms-api'

export interface PageData {
  locale: Locale
  strings: PortalStrings
}

/**
 * The language of the request and its dictionary. A server function, so the
 * dictionaries stay out of the browser bundle: the page carries just the one
 * the reader needs.
 */
export const getPageData = createServerFn({ method: 'GET' }).handler((): Promise<PageData> => {
  const request = getRequest()
  return pageData(localeFromRequest(request.headers.get('cookie'), request.headers.get('accept-language')))
})

/** A language and its dictionary. */
async function pageData(locale: Locale): Promise<PageData> {
  return { locale, strings: await dictionaryFor(locale) }
}

export type FormPageData =
  | (PageData & { kind: 'ready'; form: PublicForm; seed: string })
  | (PageData & { kind: 'not_found' })
  /** Members-only form outside an embed: the page sends the visitor to `href`. */
  | (PageData & { kind: 'redirect'; href: string })

interface FormPageInput {
  publicId: string
  embed?: string
}

/**
 * A short-lived copy of the published form (FE-015: the portal caches it for
 * 60 seconds), per host: on a workspace's custom domain forms-api answers only
 * that workspace's forms, so a copy fetched on another host never counts.
 */
const CACHE_MS = 60_000
const MAX_CACHED = 200
const cache = new Map<string, { at: number; form: PublicForm }>()

async function cachedForm(request: Request, publicId: string): Promise<{ form: PublicForm } | { status: number }> {
  const key = formCacheKey(requestHost(request), publicId)
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return { form: hit.form }
  const result = await fetchPublicForm(request, publicId)
  if (!result.ok) return { status: result.status }
  if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value as string)
  cache.set(key, { at: Date.now(), form: result.form })
  return { form: result.form }
}

/**
 * The form of a page (`/f/:publicId`, `/i/...`): fetched server side so the
 * first paint is branded, with the `frame-ancestors` policy the form's allowed
 * embed domains ask for.
 */
export const getFormPage = createServerFn({ method: 'GET' })
  .validator((input: FormPageInput) => input)
  .handler(({ data }): Promise<FormPageData> => formPage(getRequest(), data))

async function formPage(request: Request, data: FormPageInput): Promise<FormPageData> {
  const fallback = localeFromRequest(request.headers.get('cookie'), request.headers.get('accept-language'))
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(data.publicId)) return { kind: 'not_found', ...(await pageData(fallback)) }

  const found = await cachedForm(request, data.publicId)
  if (!('form' in found)) {
    if (found.status === 404) return { kind: 'not_found', ...(await pageData(fallback)) }
    // Anything else is a failure worth showing as one (and logging).
    throw new Error(`forms-api answered ${found.status} for a public form`)
  }

  const { form } = found
  const locale = localeFromRequest(request.headers.get('cookie'), request.headers.get('accept-language'), form.definition?.presentation.language)
  setResponseHeader('Content-Security-Policy', frameAncestors(form.allowedEmbedDomains))
  setResponseHeader('Cache-Control', 'private, no-store')

  const embed: EmbedMode | null = isEmbedMode(data.embed) ? data.embed : null
  if (form.respondentMode === 'members' && form.membersUrl && !embed && form.state === 'open') {
    return { kind: 'redirect', href: form.membersUrl, ...(await pageData(locale)) }
  }
  return { kind: 'ready', form, seed: crypto.randomUUID().slice(0, 8), ...(await pageData(locale)) }
}

export type HomePageData = (PageData & { kind: 'landing' }) | FormPageData

/** The form at each address of a custom domain (`host/`, `host/contact`), kept as long as a form. */
const addresses = new Map<string, { at: number; publicId: string | null }>()

async function formAt(request: Request, path: string, fetchId: () => Promise<string | null>): Promise<string | null> {
  const key = `${requestHost(request) ?? ''}/${path}`
  const hit = addresses.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.publicId
  const publicId = await fetchId()
  if (addresses.size >= MAX_CACHED) addresses.delete(addresses.keys().next().value as string)
  addresses.set(key, { at: Date.now(), publicId })
  return publicId
}

/**
 * `/`: on a workspace's custom domain with a home form, that form (as
 * `/f/<publicId>` shows it); anywhere else the landing message.
 */
export const getHomePage = createServerFn({ method: 'GET' }).handler(async (): Promise<HomePageData> => {
  const request = getRequest()
  const publicId = await formAt(request, '', () => fetchHomeForm(request))
  if (publicId) return formPage(request, { publicId })
  const locale = localeFromRequest(request.headers.get('cookie'), request.headers.get('accept-language'))
  return { kind: 'landing', ...(await pageData(locale)) }
})

/**
 * `/<path>` on a workspace's custom domain (`forms.acme.com/contact`): the form
 * its owner gave that address; not found anywhere else.
 */
export const getPathPage = createServerFn({ method: 'GET' })
  .validator((input: { path: string; embed?: string }) => input)
  .handler(async ({ data }): Promise<FormPageData> => {
    const request = getRequest()
    // Typed by hand or read off paper: `/Contact` is `/contact`.
    const path = data.path.toLowerCase()
    // Requests for files (`/apple-touch-icon.png`) never reach forms-api.
    const publicId = /^[a-z0-9-]{1,64}$/.test(path) ? await formAt(request, path, () => fetchFormAtPath(request, path)) : null
    // An empty id is one no form has, so the page is "not found" in the reader's language.
    return formPage(request, { publicId: publicId ?? '', ...(data.embed ? { embed: data.embed } : {}) })
  })
