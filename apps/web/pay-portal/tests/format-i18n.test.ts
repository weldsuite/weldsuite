import { describe, expect, it } from 'vitest'
import { payPortal as en } from '@weldsuite/i18n/locales/en/pay-portal'
import { addressLines, formatDate, formatDateTime, formatMoney, isPositive, safeImageUrl } from '@/lib/format'
import { chooseLocale, fill, intlLocale, localeFromAcceptLanguage, pageTextOf } from '@/lib/i18n'

describe('format', () => {
  it('formats money per locale', () => {
    expect(formatMoney('1234.5', 'EUR', 'en')).toBe('€1,234.50')
    expect(formatMoney('1234.5', 'EUR', 'nl').replace(/\s/g, ' ')).toBe('€ 1.234,50')
  })
  it('falls back on an unknown currency code', () => {
    expect(formatMoney('5', 'XXX', 'en')).toContain('5')
  })
  it('a date never shifts a day', () => {
    expect(formatDate('2026-11-15', 'en')).toBe('15 November 2026')
    expect(formatDate('2026-11-15', 'nl')).toBe('15 november 2026')
  })
  it('a moment is written in UTC, labelled as such', () => {
    expect(formatDateTime('2026-11-20T10:00:00Z', 'en')).toBe('20 November 2026 at 10:00 UTC')
    expect(formatDateTime('2026-11-20T10:00:00Z', 'nl')).toBe('20 november 2026 om 10:00 UTC')
    expect(formatDateTime('not a date', 'en')).toBe('not a date')
  })
  it('amounts and dates follow the language, beyond the hand-kept four', () => {
    expect(formatMoney('1234.5', 'EUR', 'de').replace(/\s/g, ' ')).toBe('1.234,50 €')
    expect(formatDate('2026-11-15', 'pl')).toBe('15 listopada 2026')
    expect(formatDate('2026-11-15', 'de')).toBe('15. November 2026')
  })
  it('address lines skip empty parts', () => {
    expect(addressLines({ line1: 'Street 1', line2: ' ', postalCode: '1234 AB', city: 'Utrecht', country: 'NL' })).toEqual([
      'Street 1',
      '1234 AB Utrecht',
      'NL',
    ])
    expect(addressLines(null)).toEqual([])
  })
  it('isPositive', () => {
    expect(isPositive('0.00')).toBe(false)
    expect(isPositive('0.01')).toBe(true)
  })
  it('logo urls must be https or an image data url', () => {
    expect(safeImageUrl('https://x.test/l.png')).toBe('https://x.test/l.png')
    expect(safeImageUrl('http://x.test/l.png')).toBeNull()
    expect(safeImageUrl('javascript:alert(1)')).toBeNull()
    expect(safeImageUrl('data:image/png;base64,AAA')).not.toBeNull()
    expect(safeImageUrl(null)).toBeNull()
  })
})

describe('locale', () => {
  it('reads Accept-Language: the first language WeldSuite speaks', () => {
    expect(localeFromAcceptLanguage('ja-JP, it-IT;q=0.9, nl-NL;q=0.8')).toBe('it')
    expect(localeFromAcceptLanguage('fr-FR, nl-NL;q=0.8')).toBe('fr')
    expect(localeFromAcceptLanguage('es-419')).toBe('es')
    expect(localeFromAcceptLanguage('de')).toBe('de')
    expect(localeFromAcceptLanguage('ja, zh-CN;q=0.5, *;q=0.1')).toBeNull()
    expect(localeFromAcceptLanguage(null)).toBeNull()
  })
  it('Norwegian Bokmål and Nynorsk are Norwegian', () => {
    expect(localeFromAcceptLanguage('nb-NO, nb;q=0.9, en;q=0.5')).toBe('no')
    expect(chooseLocale('nn', null)).toBe('no')
    expect(chooseLocale(null, 'nb-NO')).toBe('no')
  })
  it('the document language wins over the browser', () => {
    expect(chooseLocale('nl', 'en')).toBe('nl')
    expect(chooseLocale('de', 'nl-NL')).toBe('de')
    expect(chooseLocale('pl-PL', 'en')).toBe('pl')
    expect(chooseLocale(null, 'nl-NL')).toBe('nl')
    expect(chooseLocale(null, 'ja')).toBe('en')
  })
  it('a document language WeldSuite does not speak falls back to the browser, then English', () => {
    expect(chooseLocale('ja', 'nl-NL')).toBe('nl')
    expect(chooseLocale('zh', null)).toBe('en')
    expect(chooseLocale('fr-CA', 'nl')).toBe('fr')
    expect(chooseLocale('nl-BE', 'en')).toBe('nl')
  })
  it('loader data carries the page text', () => {
    expect(pageTextOf({ locale: 'nl', t: en })).toEqual({ locale: 'nl', t: en })
    expect(pageTextOf({ locale: 'xx', t: en })).toBeNull()
    expect(pageTextOf({ locale: 'en' })).toBeNull()
    expect(pageTextOf('nl')).toBeNull()
    expect(pageTextOf(undefined)).toBeNull()
  })
  it('numbers are written in the language: English is British, Norwegian Bokmål, Latin like Italian', () => {
    expect(intlLocale('en')).toBe('en-GB')
    expect(intlLocale('no')).toBe('nb-NO')
    expect(intlLocale('la')).toBe('it-IT')
    expect(intlLocale('de')).toBe('de-DE')
  })
})

describe('fill', () => {
  it('replaces placeholders and keeps an unknown one', () => {
    expect(fill(en.accept.doneBody, { name: 'Piet', when: '20 November 2026' })).toBe('Accepted by Piet on 20 November 2026.')
    expect(fill('{a} and {b}', { a: '1' })).toBe('1 and {b}')
  })
  it('does not read placeholders inside a value, or from the prototype', () => {
    expect(fill('{name} on {when}', { name: '{when}', when: 'Monday' })).toBe('{when} on Monday')
    expect(fill('{constructor}', {})).toBe('{constructor}')
  })
})
