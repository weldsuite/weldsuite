import { describe, expect, it } from 'vitest'
import { dictionaries, isLocale, LOCALES, localeFromAcceptLanguage, localeOrDefault } from './i18n'

describe('portal languages', () => {
  it('are the languages there is a dictionary for', () => {
    expect(LOCALES).toEqual(Object.keys(dictionaries))
    expect(LOCALES).toEqual(['en', 'nl', 'es', 'fr'])
    expect(isLocale('nl')).toBe(true)
    expect(isLocale('de')).toBe(false)
    expect(isLocale('toString')).toBe(false)
  })

  it('takes the first Accept-Language with a dictionary, else English', () => {
    expect(localeFromAcceptLanguage('nl-NL,nl;q=0.9,en;q=0.8')).toBe('nl')
    expect(localeFromAcceptLanguage('de-DE, nl;q=0.8')).toBe('nl')
    expect(localeFromAcceptLanguage('fr-FR')).toBe('fr')
    expect(localeFromAcceptLanguage('it-IT')).toBe('en')
    expect(localeFromAcceptLanguage(null)).toBe('en')
  })

  it("uses the recipient's language when there is a dictionary for it, else English", () => {
    expect(localeOrDefault('nl')).toBe('nl')
    expect(localeOrDefault('nl-BE')).toBe('nl')
    expect(localeOrDefault('de')).toBe('en')
    expect(localeOrDefault(null)).toBe('en')
  })

  it('formats dates per language as before', () => {
    expect(dictionaries.en.intlLocale).toBe('en-GB')
    expect(dictionaries.nl.intlLocale).toBe('nl-NL')
  })
})

type Sentence = (...args: unknown[]) => string

/** Every sentence a dictionary builds from values (its functions), by path. */
function sentences(value: unknown, path = ''): [string, Sentence][] {
  if (typeof value === 'function') return [[path, value as Sentence]]
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, inner]) => sentences(inner, path ? `${path}.${key}` : key))
  }
  return []
}

describe('sentences with values', () => {
  const english = new Map(sentences(dictionaries.en))

  it('every language has the sentences English has', () => {
    for (const dictionary of Object.values(dictionaries)) {
      expect(sentences(dictionary).map(([path]) => path).sort()).toEqual([...english.keys()].sort())
    }
  })

  it('every language fills in the values English fills in, and writes something for any value', () => {
    const values = ['Ana', 'Bea', 'Cas']
    for (const [locale, dictionary] of Object.entries(dictionaries)) {
      for (const [path, sentence] of sentences(dictionary)) {
        const shown = english.get(path)?.(...values) ?? ''
        const filled = sentence(...values)
        for (const value of values) {
          if (shown.includes(value)) expect(filled, `${locale} ${path}`).toContain(value)
        }
        for (const args of [[null, null, null], [1, 1, 1], [3, 3, 3]]) {
          expect(sentence(...args), `${locale} ${path}`).toMatch(/\S/)
        }
      }
    }
  })
})
