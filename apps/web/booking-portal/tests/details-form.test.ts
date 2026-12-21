import { bookingPortal as t } from '@weldsuite/i18n/locales/en/booking-portal'
import { describe, expect, it } from 'vitest'
import { addGuest, answersById, detailsSchema, emptyDetails, MAX_GUESTS } from '@/lib/details-form'
import { info } from './fixtures'

const questions = info.page.questions
const schema = detailsSchema(questions, t.details)
const valid = { name: 'Ada', email: 'ada@example.org', answers: ['Acme', ''], notes: '', guests: [] as string[] }

function messages(values: unknown): string[] {
  const result = schema.safeParse(values)
  return result.success ? [] : result.error.issues.map((issue) => issue.message)
}

describe('the details form', () => {
  it('accepts a complete form, and an empty optional select', () => {
    expect(schema.safeParse(valid).success).toBe(true)
  })

  it('asks for a name and a valid email, in the page language', () => {
    expect(messages({ ...valid, name: '  ' })).toEqual([t.details.nameRequired])
    expect(messages({ ...valid, email: '' })).toContain(t.details.emailRequired)
    expect(messages({ ...valid, email: 'not-an-email' })).toEqual([t.details.emailInvalid])
  })

  it('asks for a required question and checks a select against its options', () => {
    expect(messages({ ...valid, answers: ['', ''] })).toEqual([t.details.answerRequired])
    expect(messages({ ...valid, answers: ['Acme', 'Other'] })).toEqual([t.details.answerInvalid])
    expect(schema.safeParse({ ...valid, answers: ['Acme', 'Sales'] }).success).toBe(true)
  })

  it('limits notes and guests', () => {
    expect(messages({ ...valid, notes: 'x'.repeat(2001) })).toEqual([t.details.notesTooLong])
    const guests = Array.from({ length: MAX_GUESTS + 1 }, (_, i) => `g${i}@example.org`)
    expect(messages({ ...valid, guests })).toHaveLength(1)
  })

  it('adds guests once, trimmed, up to the limit', () => {
    expect(addGuest([], ' bo@example.org ')).toEqual({ ok: true, guests: ['bo@example.org'] })
    expect(addGuest(['bo@example.org'], 'BO@example.org')).toEqual({ ok: false, reason: 'duplicate' })
    expect(addGuest([], 'nope')).toEqual({ ok: false, reason: 'invalid' })
    const full = Array.from({ length: MAX_GUESTS }, (_, i) => `g${i}@example.org`)
    expect(addGuest(full, 'x@example.org')).toEqual({ ok: false, reason: 'full' })
  })

  it('sends only the answered questions, by id', () => {
    expect(answersById(questions, ['Acme', ' '])).toEqual({ q1: 'Acme' })
    expect(emptyDetails(questions).answers).toEqual(['', ''])
  })
})
