import { describe, expect, it, vi } from 'vitest'
import { applyChatFrame, toChatMessage, withOlder } from '@/lib/chat-messages'
import { broadcastSwitches, roomHostControls } from '@/lib/host-controls'
import { chatSocketUrl, openChatSocket, parseChatFrame, reconnectDelay } from '@/lib/client/chat-socket'

describe('the chat socket', () => {
  it("is on the page's own origin, with the guest in the query", () => {
    expect(chatSocketUrl({ protocol: 'https:', host: 'meet.example.org' }, 'mtg_1', 'guest:a@b.c', 'Ada L')).toBe(
      'wss://meet.example.org/ws/chat/meet_mtg_1?guestUserId=guest%3Aa%40b.c&guestName=Ada+L',
    )
    expect(chatSocketUrl({ protocol: 'http:', host: 'localhost:3036' }, 'mtg_1', 'g', 'n').startsWith('ws://localhost:3036/')).toBe(true)
  })

  it('waits longer after each failure, up to fifteen seconds', () => {
    expect([1, 2, 3, 4, 5, 6, 10].map(reconnectDelay)).toEqual([1000, 2000, 4000, 8000, 15000, 15000, 15000])
  })

  it('reads only the frames it knows', () => {
    expect(parseChatFrame(JSON.stringify({ type: 'message:deleted', id: 'm1' }))).toEqual({ type: 'message:deleted', id: 'm1' })
    expect(parseChatFrame(JSON.stringify({ type: 'typing', id: 'm1' }))).toBeNull()
    expect(parseChatFrame('{')).toBeNull()
    expect(parseChatFrame(new ArrayBuffer(2))).toBeNull()
  })

  it('reconnects after a close and stops for good when closed', () => {
    const sockets: EventTarget[] = []
    const timers: Array<() => void> = []
    const close = openChatSocket({
      meetingId: 'mtg_1',
      guestUserId: 'g',
      guestName: 'n',
      onFrame: vi.fn(),
      location: { protocol: 'https:', host: 'meet.test' },
      createSocket: () => {
        const socket = Object.assign(new EventTarget(), { close: vi.fn() })
        sockets.push(socket)
        return socket as unknown as WebSocket
      },
      setTimer: (run) => timers.push(run),
      clearTimer: vi.fn(),
    })
    sockets[0]!.dispatchEvent(new Event('close'))
    expect(timers).toHaveLength(1)
    timers[0]!()
    expect(sockets).toHaveLength(2)
    close()
    sockets[1]!.dispatchEvent(new Event('close'))
    expect(timers).toHaveLength(1)
  })

  it('hands over the frames it knows, and starts the pauses over once connected', () => {
    const sockets: EventTarget[] = []
    const pauses: Array<{ run: () => void; ms: number }> = []
    const onFrame = vi.fn()
    openChatSocket({
      meetingId: 'mtg_1',
      guestUserId: 'g',
      guestName: 'n',
      onFrame,
      location: { protocol: 'https:', host: 'meet.test' },
      createSocket: () => {
        const socket = Object.assign(new EventTarget(), { close: vi.fn() })
        sockets.push(socket)
        return socket as unknown as WebSocket
      },
      setTimer: (run, ms) => pauses.push({ run, ms }),
      clearTimer: vi.fn(),
    })
    sockets[0]!.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type: 'message:deleted', id: 'm1' }) }))
    sockets[0]!.dispatchEvent(new MessageEvent('message', { data: 'noise' }))
    expect(onFrame.mock.calls).toEqual([[{ type: 'message:deleted', id: 'm1' }]])
    sockets[0]!.dispatchEvent(new Event('close'))
    pauses[0]!.run()
    sockets[1]!.dispatchEvent(new Event('close'))
    pauses[1]!.run()
    sockets[2]!.dispatchEvent(new Event('open'))
    sockets[2]!.dispatchEvent(new Event('close'))
    expect(pauses.map((pause) => pause.ms)).toEqual([1000, 2000, 1000])
  })
})

describe('the chat list', () => {
  const stored = toChatMessage({ id: 'm1', authorId: 'u1', authorName: 'Ada', content: 'Hi', createdAt: '2026-12-17T10:00:00Z' })

  it('adds a live message once, but not our own echo', () => {
    const frame = { type: 'message' as const, id: 'm2', content: 'Hello', senderId: 'u2', senderName: 'Bo' }
    const once = applyChatFrame([stored], frame, 'guest:me')
    expect(once.map((m) => m.id)).toEqual(['m1', 'm2'])
    expect(applyChatFrame(once, frame, 'guest:me')).toBe(once)
    expect(applyChatFrame([stored], { ...frame, senderId: 'guest:me' }, 'guest:me')).toEqual([stored])
  })

  it('removes a deleted message', () => {
    expect(applyChatFrame([stored], { type: 'message:deleted', id: 'm1' }, 'guest:me')).toEqual([])
  })
})

describe('older messages', () => {
  const message = (id: string, content = id) => toChatMessage({ id, authorId: 'u1', authorName: 'Ada', content, createdAt: '2026-12-17T10:00:00Z' })

  it('go before the ones the chat holds, without doubles; the held copy stays', () => {
    const merged = withOlder([message('a'), message('b', 'from history')], [message('b', 'live'), message('c')])
    expect(merged.map((m) => m.id)).toEqual(['a', 'b', 'c'])
    expect(merged[1]?.content).toBe('live')
  })
})

describe('host controls', () => {
  it("fills in the room's defaults around the meeting's switches", () => {
    expect(roomHostControls({ allowScreenShare: false })).toMatchObject({ hostManagement: true, allowScreenShare: false, allowParticipantRecord: false, enableCaptions: false })
  })

  it("reads a host's live update", () => {
    expect(broadcastSwitches({ controlsJson: JSON.stringify({ allowVideo: false, autoEndInactivityMinutes: 10 }) })).toEqual({ allowVideo: false })
    expect(broadcastSwitches({ controlsJson: 'nope' })).toBeNull()
    expect(broadcastSwitches(undefined)).toBeNull()
  })
})
