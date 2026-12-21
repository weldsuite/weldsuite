import { describe, expect, it } from 'vitest'
import { parseManageLink, withoutManageParams } from '@/lib/manage-link'

const token = 'dGhpcy1pcy1hLXRva2Vu-_AB'

describe('the manage link', () => {
  it('reads a booking, token and action', () => {
    expect(parseManageLink(`?booking=bk_123&token=${token}&action=cancel`)).toEqual({ bookingId: 'bk_123', token, action: 'cancel' })
    expect(parseManageLink(`?booking=bk_123&token=${token}&action=reschedule`)?.action).toBe('reschedule')
    expect(parseManageLink(`?booking=bk_123&token=${token}`)?.action).toBeNull()
    expect(parseManageLink(`?booking=bk_123&token=${token}&action=delete`)?.action).toBeNull()
  })

  it('refuses a link without both, or with odd characters', () => {
    expect(parseManageLink('')).toBeNull()
    expect(parseManageLink('?booking=bk_1')).toBeNull()
    expect(parseManageLink(`?token=${token}`)).toBeNull()
    expect(parseManageLink(`?booking=bk 1&token=${token}`)).toBeNull()
    expect(parseManageLink('?booking=bk_1&token=short')).toBeNull()
    expect(parseManageLink(`?booking=../x&token=${token}`)).toBeNull()
  })

  it('takes its parameters out of the address and keeps the rest', () => {
    expect(withoutManageParams('/acme/intro', `?booking=bk_1&token=${token}&action=cancel`, '')).toBe('/acme/intro')
    expect(withoutManageParams('/acme/intro', `?ref=a&booking=bk_1&token=${token}`, '#x')).toBe('/acme/intro?ref=a#x')
  })
})
