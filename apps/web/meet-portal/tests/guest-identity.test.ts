import { describe, expect, it } from 'vitest'
import { GUEST_IDENTITY_KEY, clearGuestIdentity, guestUserIdFor, readGuestIdentity, writeGuestIdentity } from '@/lib/guest-identity'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  }
}

describe('guest identity', () => {
  it('remembers the trimmed name and email, and forgets them', () => {
    const storage = memoryStorage()
    writeGuestIdentity({ name: '  Ada  ', email: ' ada@example.com ' }, storage)
    expect(readGuestIdentity(storage)).toEqual({ name: 'Ada', email: 'ada@example.com' })
    clearGuestIdentity(storage)
    expect(readGuestIdentity(storage)).toBeNull()
  })

  it('ignores what is not a guest identity', () => {
    const storage = memoryStorage()
    storage.setItem(GUEST_IDENTITY_KEY, 'not json')
    expect(readGuestIdentity(storage)).toBeNull()
    storage.setItem(GUEST_IDENTITY_KEY, JSON.stringify({ name: '', email: 'a@b.c' }))
    expect(readGuestIdentity(storage)).toBeNull()
    writeGuestIdentity({ name: 'x'.repeat(300), email: 'a@b.c' }, storage)
    expect(storage.map.get(GUEST_IDENTITY_KEY)).toBe(JSON.stringify({ name: '', email: 'a@b.c' }))
  })

  it('carries on when storage refuses', () => {
    const refusing = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('quota')
      },
      removeItem: () => {
        throw new Error('denied')
      },
    }
    expect(readGuestIdentity(refusing)).toBeNull()
    expect(() => writeGuestIdentity({ name: 'Ada', email: 'ada@example.com' }, refusing)).not.toThrow()
    expect(() => clearGuestIdentity(refusing)).not.toThrow()
    expect(readGuestIdentity(null)).toBeNull()
  })

  it('uses localStorage by default', () => {
    writeGuestIdentity({ name: 'Bo', email: 'bo@example.com' })
    expect(readGuestIdentity()).toEqual({ name: 'Bo', email: 'bo@example.com' })
    clearGuestIdentity()
    expect(window.localStorage.getItem(GUEST_IDENTITY_KEY)).toBeNull()
  })

  it("names the guest in the meeting as the backend does", () => {
    expect(guestUserIdFor('  Ada@Example.COM ')).toBe('guest:ada@example.com')
  })
})
