/**
 * The meeting chat's live socket for a guest: `/ws/chat/meet_<meetingId>` on
 * the portal's own origin (node/server.mjs tunnels it to the backend), with
 * the guest's id and name in the query, as the backend takes a guest. It
 * reconnects with a growing pause (1 s, 2 s, 4 s … at most 15 s) until
 * closed, and hands over only the frames lib/contract.ts knows.
 */
import { chatFrameSchema, type ChatFrame } from '@/lib/contract'

export interface ChatSocketOptions {
  meetingId: string
  guestUserId: string
  guestName: string
  onFrame: (frame: ChatFrame) => void
  /** For tests: where the page is and how a socket is made. */
  location?: Pick<Location, 'protocol' | 'host'>
  createSocket?: (url: string) => WebSocket
  setTimer?: (run: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
}

/** The socket's URL on the page's own origin. */
export function chatSocketUrl(location: Pick<Location, 'protocol' | 'host'>, meetingId: string, guestUserId: string, guestName: string): string {
  const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const query = new URLSearchParams({ guestUserId, guestName })
  return `${scheme}//${location.host}/ws/chat/meet_${encodeURIComponent(meetingId)}?${query.toString()}`
}

/** The pause before reconnect attempt `attempt` (1, 2, …). */
export function reconnectDelay(attempt: number): number {
  return Math.min(1000 * 2 ** Math.min(Math.max(attempt - 1, 0), 4), 15_000)
}

/** A chat frame from a socket message, or null for anything else. */
export function parseChatFrame(data: unknown): ChatFrame | null {
  if (typeof data !== 'string') return null
  try {
    const parsed = chatFrameSchema.safeParse(JSON.parse(data))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** Opens the socket; the returned function closes it for good. */
export function openChatSocket(options: ChatSocketOptions): () => void {
  const location = options.location ?? window.location
  const createSocket = options.createSocket ?? ((url: string) => new WebSocket(url))
  const setTimer = options.setTimer ?? ((run: () => void, ms: number) => setTimeout(run, ms))
  const clearTimer = options.clearTimer ?? ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>))
  const url = chatSocketUrl(location, options.meetingId, options.guestUserId, options.guestName)

  let socket: WebSocket | null = null
  let timer: unknown = null
  let attempt = 0
  let closed = false

  const connect = () => {
    if (closed) return
    socket = createSocket(url)
    socket.addEventListener('open', () => {
      attempt = 0
    })
    socket.addEventListener('message', (event: MessageEvent) => {
      const frame = parseChatFrame(event.data)
      if (frame) options.onFrame(frame)
    })
    socket.addEventListener('close', () => {
      if (closed) return
      attempt += 1
      timer = setTimer(connect, reconnectDelay(attempt))
    })
  }

  connect()
  return () => {
    closed = true
    if (timer !== null) clearTimer(timer)
    socket?.close()
  }
}
