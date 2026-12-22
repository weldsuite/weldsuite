import { bookingPortal as t } from '@weldsuite/i18n/locales/en/booking-portal'
import { describe, expect, it } from 'vitest'
import { errorMessage } from '@/lib/errors'

describe('error codes', () => {
  it('each read as its own text', () => {
    const codes = ['VALIDATION_ERROR', 'SLOT_TAKEN', 'NOT_FOUND', 'RATE_LIMITED', 'UNAVAILABLE', 'INVALID_TOKEN', 'BOOKING_CANCELLED', 'BOOKING_STARTED']
    const texts = codes.map((code) => errorMessage(t, code))
    expect(new Set(texts).size).toBe(codes.length)
    expect(texts.every((text) => text.length > 0)).toBe(true)
  })

  it('read an unknown code as a generic failure', () => {
    expect(errorMessage(t, 'WHAT')).toBe(t.errors.generic)
  })
})
