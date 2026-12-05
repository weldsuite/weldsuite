/**
 * Who may frame a page. Only `/embed/<token>` is meant for other sites'
 * iframes (the embed code of a published deck), so only it answers
 * `frame-ancestors *`; every other response may not be framed.
 */

const EMBED_PATH = /^\/embed\/[^/]+\/?$/

export function isEmbedPath(pathname: string): boolean {
  return EMBED_PATH.test(pathname)
}

export const NO_FRAMING = "frame-ancestors 'none'"
export const ANY_FRAMING = 'frame-ancestors *'

export function frameAncestorsFor(pathname: string): string {
  return isEmbedPath(pathname) ? ANY_FRAMING : NO_FRAMING
}
