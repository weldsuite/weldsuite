import { describe, expect, it } from 'vitest'
import type { PublicForm } from '@weldsuite/app-api-client/schemas/weldforms'
import { faviconOf, formMeta } from './seo'

const form = (over: Partial<PublicForm> = {}) =>
  ({ title: 'Contact form', pageTitle: null, faviconUrl: null, definition: null, branding: { workspaceName: 'Acme', logoUrl: null }, ...over }) as unknown as PublicForm

describe('formMeta', () => {
  it("uses the page title, then the form's own, then the workspace's name", () => {
    expect(formMeta(form({ pageTitle: 'Talk to Acme' })).title).toBe('Talk to Acme')
    expect(formMeta(form()).title).toBe('Contact form')
    expect(formMeta(form({ title: '' })).title).toBe('Acme')
  })
})

describe('faviconOf', () => {
  const icon = 'https://files.acme.com/icon.png'

  it("is the icon of the form on the page, past the root's own data", () => {
    expect(faviconOf([{ locale: 'en' }, { kind: 'ready', form: form({ faviconUrl: icon }) }])).toBe(icon)
  })

  it('is none without a form or without an icon', () => {
    expect(faviconOf([undefined, { kind: 'not_found' }])).toBeNull()
    expect(faviconOf([{ kind: 'ready', form: form() }])).toBeNull()
  })
})
