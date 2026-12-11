import { boundPortal as en } from '@weldsuite/i18n/locales/en/bound-portal'
import { boundPortal as es } from '@weldsuite/i18n/locales/es/bound-portal'
import { boundPortal as fr } from '@weldsuite/i18n/locales/fr/bound-portal'
import { boundPortal as nl } from '@weldsuite/i18n/locales/nl/bound-portal'
import { languages } from '@weldsuite/i18n/locales/config'
import { describe, expect, it } from 'vitest'
import { chooseLocale, fill, localeFromAcceptLanguage, localeOfLoaderData, matchLocale } from '@/lib/i18n'
import de from '@/lib/locales/de.json'
import no from '@/lib/locales/no.json'
import pl from '@/lib/locales/pl.json'
import { dictionaryFor, hasDictionary, localize } from '@/lib/server/dictionaries'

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
  for (const name of languages.filter((l) => l !== 'en')) {
    it(`${name} has every key en has, with the same placeholders`, async () => {
      const other = flatten(await dictionaryFor(name))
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
    expect(matchLocale('de-AT')).toBe('de')
    expect(matchLocale('nb-NO')).toBe('no')
    expect(matchLocale('ja')).toBeNull()
    expect(matchLocale('toString')).toBeNull()
    expect(matchLocale(null)).toBeNull()
  })

  it('reads Accept-Language by its q-values', () => {
    expect(localeFromAcceptLanguage('ja-JP,ja;q=0.9,fr;q=0.5,nl;q=0.8')).toBe('nl')
    expect(localeFromAcceptLanguage('de-DE,de;q=0.9,en;q=0.5')).toBe('de')
    expect(localeFromAcceptLanguage('es')).toBe('es')
    expect(localeFromAcceptLanguage('ja, zh;q=0.5')).toBeNull()
    expect(localeFromAcceptLanguage('nl;q=0, fr;q=0.1')).toBe('fr')
  })

  it("prefers the page's language, then the browser's, then English", () => {
    expect(chooseLocale('nl', 'fr')).toBe('nl')
    expect(chooseLocale('pl-PL', 'fr')).toBe('pl')
    expect(chooseLocale('xx', 'fr')).toBe('fr')
    expect(chooseLocale(null, 'nb-NO,nb;q=0.9')).toBe('no')
    expect(chooseLocale(null, 'ja')).toBe('en')
  })

  it('skips a language without a dictionary', () => {
    const notGerman = (locale: string) => locale !== 'de'
    expect(chooseLocale('de', 'de-AT, fr;q=0.5', notGerman)).toBe('fr')
    expect(matchLocale('de', notGerman)).toBeNull()
  })

  it("finds a loader's locale", () => {
    expect(localeOfLoaderData({ locale: 'es' })).toBe('es')
    expect(localeOfLoaderData({ locale: 'pl' })).toBe('pl')
    expect(localeOfLoaderData({ locale: 'xx' })).toBeNull()
    expect(localeOfLoaderData(undefined)).toBeNull()
  })

  it('fills placeholders and leaves unknown ones', () => {
    expect(fill('{workspace} to {email} {nope}', { workspace: 'Acme', email: 'j***@x.test' })).toBe('Acme to j***@x.test {nope}')
  })
})

describe('memory languages', () => {
  it('has a dictionary for every language WeldSuite speaks', () => {
    for (const language of languages) expect(hasDictionary(language), language).toBe(true)
  })

  it('keeps the hand-kept languages as they are', async () => {
    for (const [language, module] of [['en', en], ['nl', nl], ['es', es], ['fr', fr]] as const) expect(await dictionaryFor(language)).toBe(module)
  })

  it('reads German and Polish from their generated files, with every key en has', async () => {
    const english = Object.keys(flatten(en)).sort()
    for (const [language, file] of [['de', de], ['pl', pl]] as const) {
      const strings = await dictionaryFor(language)
      expect(strings.notFound.title).toBe(file.notFound.title)
      expect(strings.notFound.title).not.toBe(en.notFound.title)
      expect(Object.keys(flatten(strings)).sort()).toEqual(english)
    }
  })

  it("gives a workspace's or a browser's language its strings", async () => {
    expect(await localize('de', 'en')).toEqual({ locale: 'de', strings: de })
    expect(await localize(null, 'pl-PL,pl;q=0.9')).toEqual({ locale: 'pl', strings: pl })
    expect(await localize(null, 'nb-NO')).toEqual({ locale: 'no', strings: no })
    expect((await localize('nl', 'de')).strings).toBe(nl)
    expect((await localize(null, 'ja')).strings).toBe(en)
  })
})
