import { describe, expect, it } from 'vitest'
import { brandColor, brandCss, contrast, logoSrc, readableOn } from '@/lib/brand'
import { isPlausibleToken, REASON_MAX, unsubscribeReason, type RecipientPage } from '@/lib/contract'
import { allUnsubscribed, confirmedDone, parseConfirmSearch, parsePreferencesSearch, parseUnsubscribeSearch } from '@/lib/search'

describe('tokens', () => {
  it('accepts the shapes the backend signs', () => {
    expect(isPlausibleToken('ws_abc.bsnd_1.AAAAAAAAAAAAAAAAAAAAAA')).toBe(true)
    expect(isPlausibleToken('ws_abc.bsnd_1.3.AAAAAAAAAAAAAAAAAAAAAA')).toBe(true)
    expect(isPlausibleToken('ws_abc.ABCDEFGHIJKLMNOPQRSTUVWXYZ012345')).toBe(true)
  })
  it('refuses anything else', () => {
    expect(isPlausibleToken('nodot')).toBe(false)
    expect(isPlausibleToken('../etc/passwd')).toBe(false)
    expect(isPlausibleToken('a.b.c.d.e')).toBe(false)
    expect(isPlausibleToken(`ws.${'a'.repeat(65)}`)).toBe(false)
    expect(isPlausibleToken('ws.a%2Fb')).toBe(false)
  })
})

describe('unsubscribe reason', () => {
  it('is the choice, then the words', () => {
    expect(unsubscribeReason('too_many', '')).toBe('too_many')
    expect(unsubscribeReason('other', '  far   too\nmuch ')).toBe('other: far too much')
    expect(unsubscribeReason(null, 'just because')).toBe('other: just because')
    expect(unsubscribeReason('bogus', null)).toBeUndefined()
    expect(unsubscribeReason(null, '   ')).toBeUndefined()
  })
  it('is cut to what the server keeps', () => {
    expect([...(unsubscribeReason('other', 'é'.repeat(600)) ?? '')]).toHaveLength(REASON_MAX)
  })
})

describe('brand', () => {
  it('takes only hex colours', () => {
    expect(brandColor('#ABC')).toBe('#aabbcc')
    expect(brandColor(' #1a2B3c ')).toBe('#1a2b3c')
    expect(brandColor('red')).toBeNull()
    expect(brandColor('#12345')).toBeNull()
    expect(brandColor('#fff;}body{display:none')).toBeNull()
  })
  it('picks the readable text colour', () => {
    expect(readableOn('#ffcc00')).toBe('#000000')
    expect(readableOn('#1d4ed8')).toBe('#ffffff')
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0)
  })
  it('makes CSS only from a valid colour', () => {
    expect(brandCss('#123456')).toBe(':root{--brand:#123456;--primary:#123456;--primary-foreground:#ffffff}')
    expect(brandCss('url(x)')).toBeNull()
  })
  it('loads a logo over https or from this origin only', () => {
    expect(logoSrc('https://cdn.example/logo.png')).toBe('https://cdn.example/logo.png')
    expect(logoSrc('/public/bound/a/ws_1/logo.png')).toBe('/public/bound/a/ws_1/logo.png')
    expect(logoSrc('http://cdn.example/logo.png')).toBeNull()
    expect(logoSrc('//evil.example/x.png')).toBeNull()
    expect(logoSrc('javascript:alert(1)')).toBeNull()
    expect(logoSrc('')).toBeNull()
  })
})

const page = (subscribed: [boolean, boolean], topic = true): RecipientPage => ({
  workspace: { name: 'Acme' },
  email: 'j***@example.com',
  topic: topic ? { id: 't1', name: 'News' } : null,
  topics: [
    { id: 't1', name: 'News', subscribed: subscribed[0] },
    { id: 't2', name: 'Offers', subscribed: subscribed[1] },
  ],
})

describe('search', () => {
  it('keeps only known values', () => {
    expect(parseUnsubscribeSearch({ done: 'all', error: 'rate_limited', x: 1 })).toEqual({ done: 'all', error: 'rate_limited' })
    expect(parseUnsubscribeSearch({ done: 'everything', error: '<b>' })).toEqual({})
    expect(parsePreferencesSearch({ saved: 'topics' })).toEqual({ saved: 'topics' })
    expect(parseConfirmSearch({ status: 'expired' })).toEqual({ status: 'expired' })
    expect(parseConfirmSearch({ status: 'yes' })).toEqual({})
  })
  it('believes a done only when the data agrees', () => {
    expect(confirmedDone(page([false, true]), 'topic')).toBe('topic')
    expect(confirmedDone(page([true, true]), 'topic')).toBeNull()
    expect(confirmedDone(page([false, true]), 'all')).toBeNull()
    expect(confirmedDone(page([false, false]), 'all')).toBe('all')
    expect(confirmedDone(page([false, false], false), 'topic')).toBeNull()
    expect(confirmedDone(page([false, false]), undefined)).toBeNull()
    expect(allUnsubscribed(page([false, false]))).toBe(true)
  })
})
