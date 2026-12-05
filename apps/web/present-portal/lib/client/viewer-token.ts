/**
 * The viewer token a password gave for a published link, kept for the tab so a
 * reload does not ask again. sessionStorage is per tab (and partitioned in an
 * embed); when it is blocked the token only lives as long as the page.
 */

const memory = new Map<string, string>()

const key = (linkToken: string) => `viewer:${linkToken}`

export function loadViewerToken(linkToken: string): string | null {
  try {
    return window.sessionStorage.getItem(key(linkToken)) ?? memory.get(key(linkToken)) ?? null
  } catch {
    return memory.get(key(linkToken)) ?? null
  }
}

export function saveViewerToken(linkToken: string, viewerToken: string): void {
  memory.set(key(linkToken), viewerToken)
  try {
    window.sessionStorage.setItem(key(linkToken), viewerToken)
  } catch {
    // Kept in memory for this page only.
  }
}

export function clearViewerToken(linkToken: string): void {
  memory.delete(key(linkToken))
  try {
    window.sessionStorage.removeItem(key(linkToken))
  } catch {
    // Nothing to remove.
  }
}
