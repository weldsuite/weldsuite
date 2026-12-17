import { describe, expect, it } from 'vitest'
import { DEFAULT_MEET_LABELS } from '@weldsuite/weldmeet-ui/providers/meet-labels'
import { dictionaryFor, hasDictionary, localeFromRequest } from '@/lib/server/dictionaries'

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
  it("carry the room's text in the language", async () => {
    const nl = await dictionaryFor('nl')
    const en = await dictionaryFor('en')
    expect(nl.landing.join).not.toBe(en.landing.join)
    expect(en.room.preview.turnOffCamera).toBe(DEFAULT_MEET_LABELS.preview.turnOffCamera)
    expect(nl.room.preview.turnOffCamera).not.toBe(DEFAULT_MEET_LABELS.preview.turnOffCamera)
    expect(Object.keys(en.room).sort()).toEqual(
      Object.keys(DEFAULT_MEET_LABELS)
        .filter((group) => group !== 'entityList' && group !== 'filterPills')
        .sort(),
    )
  })

  it('reads a generated language from its file', async () => {
    const de = await dictionaryFor('de')
    expect(typeof de.landing.join).toBe('string')
    expect(de.room.controls.raiseHand.length).toBeGreaterThan(0)
  })
})
