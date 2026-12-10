import { describe, expect, it } from 'vitest'
import { JOIN_CODE_PATTERN, voteSchema, type ShowPoll } from '@weldsuite/app-api-client/schemas/presentations'
import { RESPONDENT_KEY, getRespondentId, isRespondentId, newRespondentId, resetRespondentMemory } from '@/lib/client/respondent'
import { showSocketUrl, unwrapData } from '@/lib/client/api'
import { ANY_FRAMING, NO_FRAMING, frameAncestorsFor, isEmbedPath } from '@/lib/csp'
import { canAdvance, keyIndex, stepIndex, swipeDelta } from '@/lib/deck-nav'
import { playOptions, parsePlaySearch } from '@/lib/embed-options'
import { languages } from '@weldsuite/i18n/locales/config'
import { presentPortal } from '@weldsuite/i18n/locales/en/present-portal'
import { dictionaryFor, hasDictionary, localeFromRequest } from '@/lib/server/dictionaries'
import { fill, formatNumber } from '@/lib/i18n'
import de from '@/lib/locales/de.json'
import no from '@/lib/locales/no.json'
import pl from '@/lib/locales/pl.json'
import { JOIN_CODE_LENGTH, isJoinCode, normalizeJoinCode } from '@/lib/join-code'
import {
  buildAnswer,
  choiceLimit,
  completeOrder,
  draftFromAnswer,
  dropSlot,
  emptyDraft,
  moveItem,
  scoreRange,
  slotToIndex,
  toggleChoice,
  voteName,
} from '@/lib/poll-answer'
import { matchRoute } from '@/lib/server/proxy'
import { INITIAL_SHOW_STATE, parseShowEvent, reconnectDelay, reduceShowEvent, visiblePoll } from '@/lib/show-state'

const options = [
  { id: 'a', label: 'Alpha' },
  { id: 'b', label: 'Beta' },
  { id: 'c', label: 'Gamma' },
  { id: 'd', label: 'Delta' },
]

function poll(over: Partial<ShowPoll> & Pick<ShowPoll, 'kind'>): ShowPoll {
  return { id: 'p1', slideId: 's1', question: 'Which?', options, names: 'off', results: 'live', ...over }
}

class MemoryStorage {
  private data = new Map<string, string>()
  getItem(key: string): string | null {
    return this.data.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value)
  }
}

describe('join code', () => {
  it('follows the contract pattern', () => {
    expect(JOIN_CODE_LENGTH).toBe(8)
    expect(isJoinCode('12345678')).toBe(true)
    expect(isJoinCode('1234567')).toBe(false)
    expect(isJoinCode('123456789')).toBe(false)
    expect(isJoinCode('1234abcd')).toBe(false)
    expect(JOIN_CODE_PATTERN.test('00000000')).toBe(true)
  })

  it('reduces typed or pasted text to the digits of the code', () => {
    expect(normalizeJoinCode('1234 5678')).toBe('12345678')
    expect(normalizeJoinCode('1234-5678')).toBe('12345678')
    expect(normalizeJoinCode('ab12')).toBe('12')
    expect(normalizeJoinCode('1234567890')).toBe('12345678')
  })
})

describe('respondent id', () => {
  it('is 32 hex characters', () => {
    expect(isRespondentId(newRespondentId())).toBe(true)
    expect(newRespondentId()).toHaveLength(32)
    expect(isRespondentId('xyz')).toBe(false)
    expect(isRespondentId(undefined)).toBe(false)
  })

  it('is created once and kept, so a device is one respondent', () => {
    resetRespondentMemory()
    const storage = new MemoryStorage()
    const first = getRespondentId(storage)
    expect(storage.getItem(RESPONDENT_KEY)).toBe(first)
    expect(getRespondentId(storage)).toBe(first)
  })

  it('replaces a stored value that is not well formed', () => {
    resetRespondentMemory()
    const storage = new MemoryStorage()
    storage.setItem(RESPONDENT_KEY, 'not an id')
    const id = getRespondentId(storage)
    expect(isRespondentId(id)).toBe(true)
    expect(storage.getItem(RESPONDENT_KEY)).toBe(id)
  })

  it('keeps one id in memory when storage is blocked', () => {
    resetRespondentMemory()
    const blocked = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    }
    const first = getRespondentId(blocked)
    expect(getRespondentId(blocked)).toBe(first)
    expect(getRespondentId(null)).toBe(first)
  })

  it('produces ids the vote contract accepts', () => {
    const parsed = voteSchema.safeParse({ pollId: 'p1', respondentId: newRespondentId(), answer: { option: 'a' } })
    expect(parsed.success).toBe(true)
  })
})

describe('single and multiple choice', () => {
  it('builds the answer of a single choice only for a known option', () => {
    const p = poll({ kind: 'single' })
    expect(buildAnswer(p, { kind: 'single', option: null })).toBeNull()
    expect(buildAnswer(p, { kind: 'single', option: 'zzz' })).toBeNull()
    expect(buildAnswer(p, { kind: 'single', option: 'b' })).toEqual({ option: 'b' })
  })

  it('does not build the answer of another kind of poll', () => {
    expect(buildAnswer(poll({ kind: 'single' }), { kind: 'multiple', options: ['a'] })).toBeNull()
  })

  it('limits multiple choice to maxChoices and refuses the extra one', () => {
    const p = poll({ kind: 'multiple', maxChoices: 2 })
    expect(choiceLimit(p)).toBe(2)
    let r = toggleChoice([], 'a', 2)
    r = toggleChoice(r.selected, 'b', 2)
    expect(r).toEqual({ selected: ['a', 'b'], limited: false })
    const third = toggleChoice(r.selected, 'c', 2)
    expect(third).toEqual({ selected: ['a', 'b'], limited: true })
    expect(toggleChoice(r.selected, 'a', 2)).toEqual({ selected: ['b'], limited: false })
  })

  it('allows every option without maxChoices, and caps maxChoices at the option count', () => {
    expect(choiceLimit(poll({ kind: 'multiple' }))).toBe(4)
    expect(choiceLimit(poll({ kind: 'multiple', maxChoices: 9 }))).toBe(4)
  })

  it('needs at least one option and no more than the limit', () => {
    const p = poll({ kind: 'multiple', maxChoices: 2 })
    expect(buildAnswer(p, { kind: 'multiple', options: [] })).toBeNull()
    expect(buildAnswer(p, { kind: 'multiple', options: ['a', 'b', 'c'] })).toBeNull()
    expect(buildAnswer(p, { kind: 'multiple', options: ['a', 'a'] })).toBeNull()
    expect(buildAnswer(p, { kind: 'multiple', options: ['a', 'c'] })).toEqual({ options: ['a', 'c'] })
  })
})

describe('rating', () => {
  it('defaults to a scale of 1 to 5 and honours the poll scale', () => {
    expect(scoreRange({})).toEqual([1, 2, 3, 4, 5])
    expect(scoreRange({ scale: { min: 0, max: 10 } })).toHaveLength(11)
    expect(scoreRange({ scale: { min: 3, max: 1 } })).toEqual([1, 2, 3])
  })

  it('accepts a score on the scale only', () => {
    const p = poll({ kind: 'rating', scale: { min: 1, max: 5 } })
    expect(buildAnswer(p, { kind: 'rating', score: null })).toBeNull()
    expect(buildAnswer(p, { kind: 'rating', score: 0 })).toBeNull()
    expect(buildAnswer(p, { kind: 'rating', score: 6 })).toBeNull()
    expect(buildAnswer(p, { kind: 'rating', score: 4 })).toEqual({ score: 4 })
  })
})

describe('ranking', () => {
  it('starts in the poll order and always answers with every option once', () => {
    const p = poll({ kind: 'ranking' })
    expect(emptyDraft(p)).toEqual({ kind: 'ranking', order: ['a', 'b', 'c', 'd'] })
    expect(buildAnswer(p, { kind: 'ranking', order: ['c', 'a', 'b', 'd'] })).toEqual({ ranking: ['c', 'a', 'b', 'd'] })
    expect(completeOrder(p, ['d', 'zzz', 'd', 'a'])).toEqual(['d', 'a', 'b', 'c'])
  })

  it('moves an item without touching the input, clamping the target', () => {
    const order = ['a', 'b', 'c', 'd']
    expect(moveItem(order, 0, 2)).toEqual(['b', 'c', 'a', 'd'])
    expect(moveItem(order, 3, 0)).toEqual(['d', 'a', 'b', 'c'])
    expect(moveItem(order, 1, -5)).toEqual(['b', 'a', 'c', 'd'])
    expect(moveItem(order, 1, 99)).toEqual(['a', 'c', 'd', 'b'])
    expect(moveItem(order, 9, 0)).toEqual(order)
    expect(order).toEqual(['a', 'b', 'c', 'd'])
  })

  it('finds the drop slot from the items midpoints', () => {
    const mids = [10, 30, 50, 70]
    expect(dropSlot(mids, 0, 2)).toBe(0)
    expect(dropSlot(mids, 40, 0)).toBe(2)
    expect(dropSlot(mids, 200, 0)).toBe(4)
    // The dragged item's own midpoint never counts as a slot.
    expect(dropSlot(mids, 45, 2)).toBe(3)
  })

  it('turns a drop slot into the final index', () => {
    expect(slotToIndex(0, 2)).toBe(1)
    expect(slotToIndex(0, 4)).toBe(3)
    expect(slotToIndex(3, 0)).toBe(0)
    expect(slotToIndex(1, 1)).toBe(1)
    expect(slotToIndex(1, 2)).toBe(1)
  })

  it('restores a draft from the answer already sent', () => {
    const p = poll({ kind: 'ranking' })
    expect(draftFromAnswer(p, { ranking: ['b', 'a'] })).toEqual({ kind: 'ranking', order: ['b', 'a', 'c', 'd'] })
    expect(draftFromAnswer(poll({ kind: 'single' }), { option: 'c' })).toEqual({ kind: 'single', option: 'c' })
    expect(draftFromAnswer(poll({ kind: 'single' }), { option: 'nope' })).toEqual({ kind: 'single', option: null })
  })
})

describe('vote name', () => {
  it('is sent only when the poll allows names and one was typed', () => {
    expect(voteName({ names: 'off' }, 'Ann')).toBeUndefined()
    expect(voteName({ names: 'optional' }, '   ')).toBeUndefined()
    expect(voteName({ names: 'optional' }, '  Ann  ')).toBe('Ann')
    expect(voteName({ names: 'optional' }, 'x'.repeat(300))).toHaveLength(100)
  })
})

describe('show events', () => {
  it('parses what the socket sends and ignores the rest', () => {
    expect(parseShowEvent('{"type":"position","position":{"slideId":"s2","step":1}}')).toEqual({ type: 'position', position: { slideId: 's2', step: 1 } })
    expect(parseShowEvent('{"type":"ended"}')).toEqual({ type: 'ended' })
    expect(parseShowEvent('{"type":"unknown"}')).toBeNull()
    expect(parseShowEvent('{"type":"position"}')).toBeNull()
    expect(parseShowEvent('not json')).toBeNull()
    expect(parseShowEvent(new ArrayBuffer(2))).toBeNull()
  })

  it('folds events into the audience state', () => {
    let s = INITIAL_SHOW_STATE
    s = reduceShowEvent(s, { type: 'position', position: { slideId: 's2', step: 0 } })
    s = reduceShowEvent(s, { type: 'poll', state: { pollId: 'p1', open: true, showResults: false } })
    s = reduceShowEvent(s, { type: 'votes', result: { pollId: 'p1', slideId: 's2', responses: 3, counts: { a: 2, b: 1 } } })
    s = reduceShowEvent(s, { type: 'audience', count: 12 })
    s = reduceShowEvent(s, { type: 'deck', revision: 7 })
    expect(s.position?.slideId).toBe('s2')
    expect(s.pollStates.p1?.open).toBe(true)
    expect(s.results.p1?.responses).toBe(3)
    expect(s.audience).toBe(12)
    expect(s.deckRevision).toBe(7)
    expect(s.ended).toBe(false)
    expect(reduceShowEvent(s, { type: 'ended' }).ended).toBe(true)
    expect(INITIAL_SHOW_STATE.position).toBeNull()
  })

  it('picks the poll to show: open or with results, the one on the slide first', () => {
    const polls = [poll({ kind: 'single', id: 'p1', slideId: 's1' }), poll({ kind: 'single', id: 'p2', slideId: 's2' })]
    expect(visiblePoll(polls, {}, 's1')).toBeNull()
    const states = { p1: { pollId: 'p1', open: true, showResults: false }, p2: { pollId: 'p2', open: false, showResults: true } }
    expect(visiblePoll(polls, states, 's1')?.poll.id).toBe('p1')
    expect(visiblePoll(polls, states, 's2')?.poll.id).toBe('p2')
    expect(visiblePoll(polls, states, 's9')?.poll.id).toBe('p2')
    expect(visiblePoll(polls, { p1: { pollId: 'p1', open: false, showResults: false } }, 's1')).toBeNull()
  })

  it('backs off the reconnect delay up to thirty seconds', () => {
    const mid = () => 0.5
    expect(reconnectDelay(0, mid)).toBe(1000)
    expect(reconnectDelay(1, mid)).toBe(2000)
    expect(reconnectDelay(4, mid)).toBe(16000)
    expect(reconnectDelay(10, mid)).toBe(30000)
    expect(reconnectDelay(-3, mid)).toBe(1000)
  })
})

describe('deck navigation', () => {
  it('steps within the deck, stops at the ends, wraps when looping', () => {
    expect(stepIndex(0, 3, 1, false)).toBe(1)
    expect(stepIndex(2, 3, 1, false)).toBe(2)
    expect(stepIndex(0, 3, -1, false)).toBe(0)
    expect(stepIndex(2, 3, 1, true)).toBe(0)
    expect(stepIndex(0, 3, -1, true)).toBe(2)
    expect(stepIndex(0, 0, 1, true)).toBe(0)
  })

  it('autoplay stops on the last slide unless the deck loops', () => {
    expect(canAdvance(1, 3, false)).toBe(true)
    expect(canAdvance(2, 3, false)).toBe(false)
    expect(canAdvance(2, 3, true)).toBe(true)
    expect(canAdvance(0, 1, true)).toBe(false)
  })

  it('maps keys to slides', () => {
    expect(keyIndex('ArrowRight', 0, 3, false)).toBe(1)
    expect(keyIndex('ArrowLeft', 1, 3, false)).toBe(0)
    expect(keyIndex('ArrowLeft', 1, 3, false, true)).toBe(2)
    expect(keyIndex('Home', 2, 3, false)).toBe(0)
    expect(keyIndex('End', 0, 3, false)).toBe(2)
    expect(keyIndex('a', 0, 3, false)).toBeNull()
  })

  it('reads a swipe, not a scroll or a tap', () => {
    expect(swipeDelta({ dx: -120, dy: 10, ms: 200 })).toBe(1)
    expect(swipeDelta({ dx: 120, dy: 10, ms: 200 })).toBe(-1)
    expect(swipeDelta({ dx: -120, dy: 200, ms: 200 })).toBeNull()
    expect(swipeDelta({ dx: -10, dy: 0, ms: 100 })).toBeNull()
    expect(swipeDelta({ dx: -200, dy: 0, ms: 2000 })).toBeNull()
  })
})

describe('embed options', () => {
  it('reads autoplay, loop and delay from the query', () => {
    expect(playOptions(parsePlaySearch({ autoplay: '1', loop: 'true', delay: '8' }))).toEqual({ autoplay: true, loop: true, delay: 8 })
    expect(playOptions(parsePlaySearch({ autoplay: '', loop: '0' }))).toEqual({ autoplay: true, loop: false, delay: 5 })
    expect(playOptions(parsePlaySearch({}))).toEqual({ autoplay: false, loop: false, delay: 5 })
  })

  it('clamps the delay and drops what makes no sense', () => {
    expect(parsePlaySearch({ delay: '0' }).delay).toBe(1)
    expect(parsePlaySearch({ delay: '9999' }).delay).toBe(120)
    expect(parsePlaySearch({ delay: 'soon', autoplay: 'maybe' })).toEqual({})
  })
})

describe('frame ancestors', () => {
  it('lets only the embed route be framed, by anyone', () => {
    expect(isEmbedPath('/embed/abc123')).toBe(true)
    expect(isEmbedPath('/embed/abc123/')).toBe(true)
    expect(frameAncestorsFor('/embed/abc123')).toBe(ANY_FRAMING)
    expect(frameAncestorsFor('/p/abc123')).toBe(NO_FRAMING)
    expect(frameAncestorsFor('/12345678')).toBe(NO_FRAMING)
    expect(frameAncestorsFor('/')).toBe(NO_FRAMING)
    expect(frameAncestorsFor('/api/p/abc/deck')).toBe(NO_FRAMING)
    expect(frameAncestorsFor('/embed')).toBe(NO_FRAMING)
    expect(frameAncestorsFor('/embed/a/b')).toBe(NO_FRAMING)
    expect(ANY_FRAMING).toBe('frame-ancestors *')
  })
})

describe('proxy allowlist', () => {
  it('forwards the routes the pages use', () => {
    expect(matchRoute('POST', '/join')).toBeDefined()
    expect(matchRoute('GET', '/shows/shw_1/deck')).toBeDefined()
    expect(matchRoute('POST', '/shows/shw_1/votes')).toBeDefined()
    expect(matchRoute('GET', '/shows/shw_1/media/file_1')?.media).toBe(true)
    expect(matchRoute('GET', '/p/tok')).toBeDefined()
    expect(matchRoute('POST', '/p/tok/unlock')).toBeDefined()
    expect(matchRoute('GET', '/p/tok/deck')).toBeDefined()
    expect(matchRoute('GET', '/p/tok/media/file_1')?.media).toBe(true)
  })

  it('refuses everything else', () => {
    expect(matchRoute('GET', '/join')).toBeUndefined()
    expect(matchRoute('POST', '/shows/shw_1/deck')).toBeUndefined()
    expect(matchRoute('GET', '/shows/../x/deck')).toBeUndefined()
    expect(matchRoute('GET', '/shows/shw_1/votes')).toBeUndefined()
    expect(matchRoute('DELETE', '/p/tok')).toBeUndefined()
    expect(matchRoute('GET', '/internal/x')).toBeUndefined()
    expect(matchRoute('GET', '/p/tok/../../internal')).toBeUndefined()
  })
})

describe('api helpers', () => {
  it('opens the data envelope and takes a bare body as it is', () => {
    expect(unwrapData({ data: { token: 't' } })).toEqual({ token: 't' })
    expect(unwrapData({ token: 't' })).toEqual({ token: 't' })
    expect(unwrapData(null)).toBeNull()
  })

  it('builds the socket URL on the portal origin', () => {
    expect(showSocketUrl('shw_1', 'a.b.c', { protocol: 'https:', host: 'present.example.org' })).toBe('wss://present.example.org/ws/show/shw_1?token=a.b.c')
    expect(showSocketUrl('shw_1', 'x y', { protocol: 'http:', host: 'localhost:3035' })).toBe('ws://localhost:3035/ws/show/shw_1?token=x%20y')
  })
})

describe('language', () => {
  it('uses the locale cookie, then Accept-Language, then English', () => {
    expect(localeFromRequest('locale=nl', 'en')).toBe('nl')
    expect(localeFromRequest(null, 'nl-NL,nl;q=0.9,en;q=0.8')).toBe('nl')
    expect(localeFromRequest('locale=de', 'it')).toBe('de')
    expect(localeFromRequest('locale=xx', 'fr')).toBe('fr')
    expect(localeFromRequest('locale=es', 'nl')).toBe('es')
    expect(localeFromRequest(null, 'ja, ko;q=0.5')).toBe('en')
    expect(localeFromRequest(null, null)).toBe('en')
  })

  it('matches a tag on its language, across all forty', () => {
    expect(localeFromRequest(null, 'de-AT,de;q=0.9')).toBe('de')
    expect(localeFromRequest(null, 'nb-NO,nb;q=0.9,en;q=0.5')).toBe('no')
    expect(localeFromRequest('locale=nn', 'en')).toBe('no')
    expect(localeFromRequest('locale=pl-PL', 'en')).toBe('pl')
    expect(localeFromRequest('locale=toString', 'xx, cs;q=0.5')).toBe('cs')
  })

  it('writes numbers as the language does', () => {
    expect(formatNumber(4.25, 'en', 1)).toBe('4.3')
    expect(formatNumber(4.25, 'de', 1)).toBe('4,3')
    expect(formatNumber(4, 'pl', 1)).toBe('4')
    expect(formatNumber(1234, 'en')).toBe('1,234')
  })

  it('fills placeholders and leaves unknown ones', () => {
    expect(fill('Slide {number} of {total}', { number: 2, total: 5 })).toBe('Slide 2 of 5')
    expect(fill('Hello {who}', {})).toBe('Hello {who}')
  })
})

describe('dictionaryFor', () => {
  const keys = (value: unknown, prefix = ''): string[] =>
    value && typeof value === 'object'
      ? Object.entries(value).flatMap(([key, inner]) => keys(inner, `${prefix}${key}.`))
      : [prefix]

  it('gives each language a dictionary with every key English has', async () => {
    const english = keys(await dictionaryFor('en')).sort()
    for (const locale of languages.filter((l) => l !== 'en')) {
      expect(hasDictionary(locale), locale).toBe(true)
      const strings = await dictionaryFor(locale)
      expect(strings, locale).not.toBe(presentPortal)
      expect(keys(strings).sort(), locale).toEqual(english)
    }
  })

  it('reads German and Polish from their generated files', async () => {
    expect(await dictionaryFor('en')).toBe(presentPortal)
    expect(await dictionaryFor(localeFromRequest(null, 'de-DE,de;q=0.9'))).toEqual(de)
    expect(await dictionaryFor(localeFromRequest('locale=pl', 'en'))).toEqual(pl)
    expect(await dictionaryFor(localeFromRequest(null, 'nb-NO'))).toEqual(no)
    expect((await dictionaryFor('pl')).notFound.title).not.toBe(presentPortal.notFound.title)
  })
})
