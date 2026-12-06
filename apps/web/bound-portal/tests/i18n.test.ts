import { boundPortal as en } from '@weldsuite/i18n/locales/en/bound-portal'
import { boundPortal as es } from '@weldsuite/i18n/locales/es/bound-portal'
import { boundPortal as fr } from '@weldsuite/i18n/locales/fr/bound-portal'
import { boundPortal as nl } from '@weldsuite/i18n/locales/nl/bound-portal'
import { describe, expect, it } from 'vitest'
import { chooseLocale, fill, localeFromAcceptLanguage, localeOfLoaderData, matchLocale } from '@/lib/i18n'

/** Every string of a dictionary by its dotted key. */
function flatten(value: unknown, prefix = ''): Record<string, string> {
  if (typeof value === 'string') return { [prefix]: value }
  const out: Record<string, string> = {}
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) Object.assign(out, flatten(child, prefix ? `${prefix}.${key}` : key))
  return out
}

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('dictionaries', () => {
  const english = flatten(en)
  for (const [name, dictionary] of Object.entries({ nl, es, fr })) {
    it(`${name} has every key en has, with the same placeholders`, () => {
      const other = flatten(dictionary)
      expect(Object.keys(other).sort()).toEqual(Object.keys(english).sort())
      for (const [key, text] of Object.entries(english)) {
        expect(placeholders(other[key] ?? ''), `${name}: ${key}`).toEqual(placeholders(text))
        expect(other[key]?.trim(), `${name}: ${key}`).not.toBe('')
      }
    })
  }
})

describe('locale', () => {
  it('matches a language tag to one of ours', () => {
    expect(matchLocale('nl-NL')).toBe('nl')
    expect(matchLocale('FR_be')).toBe('fr')
    expect(matchLocale('de')).toBeNull()
    expect(matchLocale(null)).toBeNull()
  })

  it('reads Accept-Language by its q-values', () => {
    expect(localeFromAcceptLanguage('de-DE,de;q=0.9,fr;q=0.5,nl;q=0.8')).toBe('nl')
    expect(localeFromAcceptLanguage('es')).toBe('es')
    expect(localeFromAcceptLanguage('de, ja;q=0.5')).toBeNull()
    expect(localeFromAcceptLanguage('nl;q=0, fr;q=0.1')).toBe('fr')
  })

  it("prefers the page's language, then the browser's, then English", () => {
    expect(chooseLocale('nl', 'fr')).toBe('nl')
    expect(chooseLocale('de', 'fr')).toBe('fr')
    expect(chooseLocale(null, 'ja')).toBe('en')
  })

  it("finds a loader's locale", () => {
    expect(localeOfLoaderData({ locale: 'es' })).toBe('es')
    expect(localeOfLoaderData({ locale: 'xx' })).toBeNull()
    expect(localeOfLoaderData(undefined)).toBeNull()
  })

  it('fills placeholders and leaves unknown ones', () => {
    expect(fill('{workspace} to {email} {nope}', { workspace: 'Acme', email: 'j***@x.test' })).toBe('Acme to j***@x.test {nope}')
  })
})
