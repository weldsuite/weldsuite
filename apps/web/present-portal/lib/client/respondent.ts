/**
 * The id a device keeps so a person can change a vote but not vote twice:
 * 32 random hex characters in localStorage (the contract asks for 16 to 64).
 * Storage can be blocked (private modes, an embed with partitioned storage
 * turned off); the id then lives in memory for the page.
 */

export const RESPONDENT_KEY = 'respondentId'
const RESPONDENT_ID = /^[0-9a-f]{32}$/

type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem'>

let memoryId: string | null = null

export function isRespondentId(value: unknown): value is string {
  return typeof value === 'string' && RESPONDENT_ID.test(value)
}

/** 32 random hex characters. */
export function newRespondentId(random: (bytes: Uint8Array) => Uint8Array = (bytes) => crypto.getRandomValues(bytes)): string {
  return Array.from(random(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
}

function defaultStorage(): KeyValueStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

/** The device's id: the stored one when it is well formed, else a new one that is stored. */
export function getRespondentId(storage: KeyValueStorage | null = defaultStorage(), random?: (bytes: Uint8Array) => Uint8Array): string {
  try {
    const stored = storage?.getItem(RESPONDENT_KEY)
    if (isRespondentId(stored)) return stored
  } catch {
    // Reading is blocked: fall through to the memory copy.
  }
  const id = memoryId ?? newRespondentId(random)
  memoryId = id
  try {
    storage?.setItem(RESPONDENT_KEY, id)
  } catch {
    // Kept in memory for this page only.
  }
  return id
}

/** For tests: forget the in-memory copy. */
export function resetRespondentMemory(): void {
  memoryId = null
}
