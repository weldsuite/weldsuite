import { cleanup, render, screen } from '@testing-library/react'
import { handKeptLanguages, languages } from '@weldsuite/i18n/locales/config'
import { payPortal as en } from '@weldsuite/i18n/locales/en/pay-portal'
import { payPortal as es } from '@weldsuite/i18n/locales/es/pay-portal'
import { payPortal as fr } from '@weldsuite/i18n/locales/fr/pay-portal'
import { payPortal as nl } from '@weldsuite/i18n/locales/nl/pay-portal'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DocumentPage } from '@/components/document-page'
import { chooseLocale, fill } from '@/lib/i18n'
import de from '@/lib/locales/de.json'
import pl from '@/lib/locales/pl.json'
import { pageText } from '@/lib/server/dictionaries'
import { makeDocument } from './fixtures'

afterEach(cleanup)

const actions = { pay: vi.fn(), accept: vi.fn(), navigate: vi.fn() }

/** Every leaf of a dictionary as `[path, value]`. */
function leaves(value: unknown, path = ''): Array<[string, unknown]> {
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, child]) => leaves(child, path ? `${path}.${key}` : key))
  return [[path, value]]
}

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort()

describe('dictionaries', () => {
  it('a document in German or Polish is read with the file the translation memory wrote', async () => {
    expect(await pageText(chooseLocale('de', 'en-GB'))).toEqual({ locale: 'de', t: de })
    expect(await pageText(chooseLocale('pl-PL', 'nl'))).toEqual({ locale: 'pl', t: pl })
  })

  it('a German document renders in German, its amounts and placeholders included', async () => {
    const { locale, t } = await pageText(chooseLocale('de', 'en'))
    render(<DocumentPage document={makeDocument({ locale: 'de' })} locale={locale} t={t} pdfHref="/p" actions={actions} />)
    expect(de.kind.invoice).not.toBe(en.kind.invoice)
    expect(screen.getByText(de.kind.invoice)).toBeTruthy()
    expect(screen.getByText(fill(de.totals.vatAt, { rate: '21' }))).toBeTruthy()
    expect(screen.getAllByText(/^242,00\s€$/).length).toBeGreaterThan(0)
  })

  it('a Polish document renders in Polish', async () => {
    const { locale, t } = await pageText(chooseLocale('pl', null))
    render(<DocumentPage document={makeDocument({ locale: 'pl' })} locale={locale} t={t} pdfHref="/p" actions={actions} />)
    expect(pl.lines.description).not.toBe(en.lines.description)
    expect(screen.getByText(pl.kind.invoice)).toBeTruthy()
    expect(screen.getAllByText(pl.lines.description).length).toBeGreaterThan(0)
    expect(screen.getByText('15 listopada 2026')).toBeTruthy()
  })

  it('the hand-kept languages are the modules of @weldsuite/i18n', async () => {
    expect((await pageText('en')).t).toBe(en)
    expect((await pageText('nl')).t).toBe(nl)
    expect((await pageText('es')).t).toBe(es)
    expect((await pageText('fr')).t).toBe(fr)
  })

  it('there is one generated file for each language that is not hand-kept, and no other', () => {
    const files = Object.keys(import.meta.glob('../lib/locales/*.json')).sort()
    const expected = languages.filter((language) => !handKeptLanguages.includes(language)).map((language) => `../lib/locales/${language}.json`)
    expect(files).toEqual(expected.sort())
  })

  it('every language has every text English has, each a string with the same placeholders', async () => {
    const english = leaves(en)
    for (const language of languages) {
      const { locale, t } = await pageText(language)
      expect(locale).toBe(language)
      const translated = new Map(leaves(t))
      expect([...translated.keys()].sort(), language).toEqual(english.map(([path]) => path).sort())
      for (const [path, text] of english) {
        const value = translated.get(path)
        expect(typeof value, `${language} ${path}`).toBe('string')
        expect(placeholders(String(value)), `${language} ${path}`).toEqual(placeholders(String(text)))
      }
    }
  })
})
