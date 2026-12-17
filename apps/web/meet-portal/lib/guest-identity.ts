/**
 * The name and email a guest joined with, kept in this browser's
 * localStorage so the next meeting's form is filled in. "Not you?" clears it.
 * Storage may be missing or refuse (private browsing, a full quota, a
 * blocked origin): then nothing is remembered and nothing breaks.
 */
import { z } from 'zod'

export const GUEST_IDENTITY_KEY = 'weldmeet:guest-identity'

export const guestIdentitySchema = z.object({
  name: z.string().trim().min(1).max(255),
  email: z.string().trim().min(1).max(255),
})
export type GuestIdentity = z.infer<typeof guestIdentitySchema>

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function browserStorage(): KeyValueStore | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

/** The remembered guest, or null when there is none or it is not a valid one. */
export function readGuestIdentity(storage: KeyValueStore | null = browserStorage()): GuestIdentity | null {
  try {
    const raw = storage?.getItem(GUEST_IDENTITY_KEY)
    if (!raw) return null
    const parsed = guestIdentitySchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** Remembers the guest for the next meeting. */
export function writeGuestIdentity(identity: GuestIdentity, storage: KeyValueStore | null = browserStorage()): void {
  const parsed = guestIdentitySchema.safeParse(identity)
  if (!parsed.success) return
  try {
    storage?.setItem(GUEST_IDENTITY_KEY, JSON.stringify(parsed.data))
  } catch {
    // Not remembered: the form asks again next time.
  }
}

/** Forgets the guest ("Not you?"). */
export function clearGuestIdentity(storage: KeyValueStore | null = browserStorage()): void {
  try {
    storage?.removeItem(GUEST_IDENTITY_KEY)
  } catch {
    // Nothing to forget.
  }
}

/**
 * The guest's id in the meeting, `guest:<email>` (the email trimmed and in
 * lowercase, as the backend stores it). Everyone in the room picks the
 * guest's person colour from it, so the guest's own tiles use it too.
 */
export function guestUserIdFor(email: string): string {
  return `guest:${email.trim().toLowerCase()}`
}
