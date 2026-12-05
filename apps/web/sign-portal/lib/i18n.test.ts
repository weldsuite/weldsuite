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
