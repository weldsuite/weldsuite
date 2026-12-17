import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import type { MeetingChatNotificationProps, SharedMeetingChatPanelProps } from '@weldsuite/weldmeet-ui'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GuestChat } from '@/components/guest-chat'
import { listMessages, sendMessage, type ApiResult } from '@/lib/client/api'
import { openChatSocket, type ChatSocketOptions } from '@/lib/client/chat-socket'
import type { MeetingMessage, MessagePage } from '@/lib/contract'
import { renderInPortal, t } from './render'

vi.mock('@/lib/client/api')
vi.mock('@/lib/client/chat-socket')

// The shared panel is the chat's view, tested in @weldsuite/weldmeet-ui: here it lists what it is given.
const panel = vi.hoisted(() => ({
  chat: null as SharedMeetingChatPanelProps | null,
  notification: null as MeetingChatNotificationProps | null,
}))
vi.mock('@weldsuite/weldmeet-ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@weldsuite/weldmeet-ui')>()),
  SharedMeetingChatPanel: (props: SharedMeetingChatPanelProps) => {
    panel.chat = props
    return (
      <ul aria-label="chat">
        {props.messages.map((m) => (
          <li key={m.id}>{m._optimistic ? `${m.content} (sending)` : m.content}</li>
        ))}
      </ul>
    )
  },
  MeetingChatNotification: (props: MeetingChatNotificationProps) => {
    panel.notification = props
    return null
  },
}))

const close = vi.fn()
let socket: ChatSocketOptions | null = null

beforeEach(() => {
  vi.mocked(openChatSocket).mockImplementation((options) => {
    socket = options
    return close
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  socket = null
  panel.chat = null
  panel.notification = null
})

function stored(id: string, content = id): MeetingMessage {
  return { id, authorId: 'user_1', authorName: 'Ada', content, createdAt: '2026-12-17T10:00:00Z' }
}

function page(messages: MeetingMessage[], nextCursor: string | null = null): ApiResult<MessagePage> {
  return { ok: true, data: { messages, hasMore: nextCursor !== null, nextCursor } }
}

function shown(): string[] {
  return screen.queryAllByRole('listitem').map((item) => item.textContent ?? '')
}

function renderChat() {
  const onOpen = vi.fn()
  renderInPortal(
    <GuestChat
      meetingId="mtg_1"
      guestToken="guest-token"
      guestUserId="guest:me@example.com"
      guestName="Me"
      isOpen
      onClose={vi.fn()}
      onOpen={onOpen}
      notificationHost={null}
      participants={[{ id: 'peer-1', name: 'Ada', avatar: null }]}
    />,
  )
  return onOpen
}

describe('the guest chat', () => {
  it('shows the history oldest first, and older pages on request', async () => {
    vi.mocked(listMessages).mockResolvedValueOnce(page([stored('m3'), stored('m2')], 'c2')).mockResolvedValueOnce(page([stored('m1')]))
    renderChat()
    await waitFor(() => expect(shown()).toEqual(['m2', 'm3']))
    expect(panel.chat).toMatchObject({ isLoading: false, hasNextPage: true, currentUserId: 'guest:me@example.com', readOnlyActions: true })
    expect(listMessages).toHaveBeenCalledWith('guest-token')
    act(() => panel.chat!.onFetchNextPage!())
    await waitFor(() => expect(shown()).toEqual(['m1', 'm2', 'm3']))
    expect(listMessages).toHaveBeenLastCalledWith('guest-token', 'c2')
    expect(panel.chat!.hasNextPage).toBe(false)
    act(() => panel.chat!.onFetchNextPage!())
    expect(listMessages).toHaveBeenCalledTimes(2)
  })

  it('says so when the history does not load, and keeps an older page that fails', async () => {
    const error = vi.spyOn(toast, 'error')
    vi.mocked(listMessages).mockResolvedValueOnce({ ok: false, status: 0, code: 'NETWORK' })
    renderChat()
    await waitFor(() => expect(error).toHaveBeenCalledWith(t.chat.loadFailed))
    expect(panel.chat!.isLoading).toBe(false)
    cleanup()
    vi.mocked(listMessages).mockResolvedValueOnce(page([stored('m2')], 'c1')).mockResolvedValueOnce({ ok: false, status: 500, code: 'HTTP_500' })
    renderChat()
    await waitFor(() => expect(shown()).toEqual(['m2']))
    act(() => panel.chat!.onFetchNextPage!())
    await waitFor(() => expect(panel.chat!.isFetchingNextPage).toBe(false))
    expect(shown()).toEqual(['m2'])
    expect(panel.chat!.hasNextPage).toBe(true)
  })

  it('adds the live messages of the others, not its own echo', async () => {
    vi.mocked(listMessages).mockResolvedValueOnce(page([]))
    const onOpen = renderChat()
    await waitFor(() => expect(panel.chat!.isLoading).toBe(false))
    expect(socket).toMatchObject({ meetingId: 'mtg_1', guestUserId: 'guest:me@example.com', guestName: 'Me' })
    act(() => socket!.onFrame({ type: 'message', id: 'm9', content: 'Hello', senderId: 'user_1', senderName: 'Ada' }))
    act(() => socket!.onFrame({ type: 'message', id: 'm10', content: 'Echo', senderId: 'guest:me@example.com', senderName: 'Me' }))
    expect(shown()).toEqual(['Hello'])
    expect(panel.notification).toMatchObject({ isChatOpen: true, currentUserId: 'guest:me@example.com' })
    expect(panel.notification!.onOpenChat).toBe(onOpen)
  })

  it('shows a message while it is sent, then as saved', async () => {
    vi.mocked(listMessages).mockResolvedValueOnce(page([]))
    let answer: (result: ApiResult<MeetingMessage>) => void = () => undefined
    vi.mocked(sendMessage).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    renderChat()
    await waitFor(() => expect(panel.chat!.isLoading).toBe(false))
    let sent: Promise<void> | void = undefined
    act(() => {
      sent = panel.chat!.onSendMessage('Hi all', undefined, '<p>Hi all</p>')
    })
    expect(shown()).toEqual(['Hi all (sending)'])
    expect(sendMessage).toHaveBeenCalledWith('guest-token', 'Hi all', '<p>Hi all</p>')
    await act(async () => {
      answer({ ok: true, data: stored('m5', 'Hi all') })
      await sent
    })
    expect(shown()).toEqual(['Hi all'])
  })

  it('takes a message back that did not send, so the panel restores the draft', async () => {
    const error = vi.spyOn(toast, 'error')
    vi.mocked(listMessages).mockResolvedValueOnce(page([]))
    vi.mocked(sendMessage).mockResolvedValueOnce({ ok: false, status: 429, code: 'RATE_LIMITED' })
    renderChat()
    await waitFor(() => expect(panel.chat!.isLoading).toBe(false))
    await act(async () => {
      await expect(panel.chat!.onSendMessage('Hi')).rejects.toThrow('RATE_LIMITED')
    })
    expect(shown()).toEqual([])
    expect(error).toHaveBeenCalledWith(t.chat.sendFailed)
  })

  it('sends nothing empty', async () => {
    vi.mocked(listMessages).mockResolvedValueOnce(page([]))
    renderChat()
    await act(async () => {
      await panel.chat!.onSendMessage('   ')
    })
    expect(sendMessage).not.toHaveBeenCalled()
  })

  it('closes the socket when the room goes', async () => {
    vi.mocked(listMessages).mockResolvedValueOnce(page([]))
    renderChat()
    await waitFor(() => expect(panel.chat!.isLoading).toBe(false))
    cleanup()
    expect(close).toHaveBeenCalled()
  })

  it('needs the portal around it', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(() =>
      render(<GuestChat meetingId="m" guestToken="g" guestUserId="u" guestName="n" isOpen={false} onClose={vi.fn()} participants={[]} />),
    ).toThrow('PortalProvider is missing')
  })
})
