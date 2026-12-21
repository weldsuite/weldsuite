import { describe, expect, it } from 'vitest'
import { bookingPortal as en } from '@weldsuite/i18n/locales/en/booking-portal'
import { bookingPortal as nl } from '@weldsuite/i18n/locales/nl/booking-portal'
import { bookingPortal as es } from '@weldsuite/i18n/locales/es/booking-portal'
import { bookingPortal as fr } from '@weldsuite/i18n/locales/fr/booking-portal'
import { dictionaryFor, hasDictionary, localeFromRequest } from '@/lib/server/dictionaries'

/** Every leaf of a dictionary as `path` -> text. */
function leaves(value: unknown, path = ''): Array<[string, string]> {
  if (typeof value === 'string') return [[path, value]]
  return Object.entries(value as Record<string, unknown>).flatMap(([key, inner]) => leaves(inner, path ? `${path}.${key}` : key))
}
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort()

describe('the language of a request', () => {
  it('follows the locale cookie, then Accept-Language, then English', () => {
    expect(localeFromRequest('locale=fr', 'nl-NL,nl;q=0.9')).toBe('fr')
    expect(localeFromRequest(null, 'nl-BE,nl;q=0.9,en;q=0.8')).toBe('nl')
    expect(localeFromRequest(null, 'de-AT,de;q=0.9')).toBe('de')
    expect(localeFromRequest(null, 'xx-YY')).toBe('en')
    expect(localeFromRequest(null, null)).toBe('en')
  })

  it('has a dictionary for the hand-kept languages and the generated ones', () => {
    for (const locale of ['en', 'nl', 'es', 'fr', 'de'] as const) expect(hasDictionary(locale)).toBe(true)
  })
})

describe('the dictionaries', () => {
  it('have every key of English, with the same placeholders, in every hand-kept language', () => {
    const base = leaves(en)
    for (const other of [nl, es, fr]) {
      const map = new Map(leaves(other))
      expect([...map.keys()].sort()).toEqual(base.map(([key]) => key).sort())
      for (const [key, text] of base) {
        expect(map.get(key)?.trim().length, key).toBeGreaterThan(0)
        expect(placeholders(map.get(key)!), key).toEqual(placeholders(text))
      }
    }
  })

  it('read in the language', async () => {
    expect((await dictionaryFor('nl')).details.confirm).not.toBe((await dictionaryFor('en')).details.confirm)
    expect(await dictionaryFor('en')).toEqual(en)
  })

  it('read a generated language from its file, complete', async () => {
    const de = await dictionaryFor('de')
    expect(leaves(de).map(([key]) => key).sort()).toEqual(leaves(en).map(([key]) => key).sort())
    expect(leaves(de).every(([, text]) => text.length > 0)).toBe(true)
  })
})
