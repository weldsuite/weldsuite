/**
 * Reads what a guest pastes on the start page: the portal's meeting link
 * (`https://meet.example.org/<workspace>/<code>`, with or without the scheme
 * or host) or the platform's (`…/w/<workspace>/weldmeet/join/<code>`), and
 * answers the portal path to open, or null when it is not a meeting link.
 */

const WORKSPACE = /^[A-Za-z0-9_-]{1,64}$/
const JOIN_CODE = /^[A-Za-z0-9_.~-]{1,50}$/

export interface MeetingRef {
  workspaceId: string
  joinCode: string
}

function decode(segment: string): string | null {
  try {
    return decodeURIComponent(segment)
  } catch {
    return null
  }
}

/** The workspace and join code in a link's path: the portal's `/<workspace>/<code>` or the platform's `/w/<workspace>/weldmeet/join/<code>`. */
function idsOf(parts: readonly string[]): [string?, string?] {
  if (parts.length === 5 && parts[0] === 'w' && parts[2] === 'weldmeet' && parts[3] === 'join') return [parts[1], parts[4]]
  if (parts.length === 2) return [parts[0], parts[1]]
  return []
}

/** The workspace and join code in a link, or null. */
export function parseMeetingLink(input: string): MeetingRef | null {
  const value = input.trim()
  if (!value || value.length > 2048) return null
  let path: string
  try {
    const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(value)
    // A bare `workspace/code` is a path; `host/workspace/code` has a dot in its first part.
    const firstPart = value.split('/')[0] ?? ''
    let candidate = `https://x.invalid/${value}`
    if (hasScheme) candidate = value
    else if (firstPart.includes('.') || firstPart.includes(':')) candidate = `https://${value}`
    const url = new URL(candidate)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    path = url.pathname
  } catch {
    return null
  }
  const segments = path.split('/').filter(Boolean).map(decode)
  if (segments.some((segment) => segment === null)) return null
  const parts = segments as string[]
  const [workspaceId, joinCode] = idsOf(parts)
  if (!workspaceId || !joinCode || !WORKSPACE.test(workspaceId) || !JOIN_CODE.test(joinCode)) return null
  return { workspaceId, joinCode }
}

/** The portal's own path of a meeting. */
export function meetingPath({ workspaceId, joinCode }: MeetingRef): string {
  return `/${encodeURIComponent(workspaceId)}/${encodeURIComponent(joinCode)}`
}
