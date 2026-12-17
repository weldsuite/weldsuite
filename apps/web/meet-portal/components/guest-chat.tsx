import {
  MeetingChatNotification,
  SharedMeetingChatPanel,
  type ChatMessage,
  type ChatMessageAttachment,
  type ChatParticipant,
} from '@weldsuite/weldmeet-ui'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { usePortal } from '@/components/portal-context'
import { listMessages, sendMessage } from '@/lib/client/api'
import { openChatSocket } from '@/lib/client/chat-socket'
import { applyChatFrame, toChatMessage } from '@/lib/chat-messages'

interface GuestChatProps {
  meetingId: string
  guestToken: string
  guestUserId: string
  guestName: string
  isOpen: boolean
  onClose: () => void
  onOpen?: () => void
  notificationHost?: HTMLElement | null
  /** The people in the call, for the composer's @-mentions. */
  participants: ChatParticipant[]
}

/** One random id for an optimistic message. */
function optimisticId(): string {
  return `optimistic_${crypto.randomUUID()}`
}

/**
 * The meeting chat for a guest: the shared panel of @weldsuite/weldmeet-ui on
 * the guest routes (the history, older pages, sending) and the live socket,
 * which stays open while the panel is closed so a new message can pop up.
 * Guests do not moderate and do not attach files.
 */
export function GuestChat({ meetingId, guestToken, guestUserId, guestName, isOpen, onClose, onOpen, notificationHost, participants }: Readonly<GuestChatProps>) {
  const { t } = usePortal()
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [loading, setLoading] = useState(true)
  const [cursor, setCursor] = useState<string | null>(null)
  const [fetchingOlder, setFetchingOlder] = useState(false)

  // The history, once, when the room opens.
  useEffect(() => {
    let cancelled = false
    void listMessages(guestToken).then((result) => {
      if (cancelled) return
      setLoading(false)
      if (!result.ok) {
        toast.error(t.chat.loadFailed)
        return
      }
      const history = result.data.messages.slice().reverse().map(toChatMessage)
      setMessages((live) => [...history, ...live.filter((m) => !history.some((h) => h.id === m.id))])
      setCursor(result.data.hasMore ? (result.data.nextCursor ?? null) : null)
    })
    return () => {
      cancelled = true
    }
  }, [guestToken, t])

  useEffect(
    () =>
      openChatSocket({
        meetingId,
        guestUserId,
        guestName,
        onFrame: (frame) => setMessages((previous) => applyChatFrame(previous, frame, guestUserId)),
      }),
    [meetingId, guestUserId, guestName],
  )

  const fetchOlder = useCallback(() => {
    if (!cursor || fetchingOlder) return
    setFetchingOlder(true)
    void listMessages(guestToken, cursor).then((result) => {
      setFetchingOlder(false)
      if (!result.ok) return
      const older = result.data.messages.slice().reverse().map(toChatMessage)
      setMessages((current) => [...older.filter((o) => !current.some((m) => m.id === o.id)), ...current])
      setCursor(result.data.hasMore ? (result.data.nextCursor ?? null) : null)
    })
  }, [cursor, fetchingOlder, guestToken])

  const send = useCallback(
    async (content: string, _attachments?: ChatMessageAttachment[], html?: string) => {
      if (!content.trim()) return
      const id = optimisticId()
      const optimistic: ChatMessage = {
        id,
        authorId: guestUserId,
        authorName: guestName,
        authorAvatar: null,
        content,
        htmlContent: html ?? null,
        type: 'message',
        createdAt: new Date().toISOString(),
        _optimistic: true,
      }
      setMessages((previous) => [...previous, optimistic])
      const result = await sendMessage(guestToken, content, html)
      if (!result.ok) {
        setMessages((previous) => previous.filter((m) => m.id !== id))
        toast.error(t.chat.sendFailed)
        // The panel puts the draft back.
        throw new Error(result.code)
      }
      const saved = toChatMessage(result.data)
      setMessages((previous) => previous.filter((m) => m.id !== saved.id).map((m) => (m.id === id ? saved : m)))
    },
    [guestToken, guestUserId, guestName, t],
  )

  return (
    <>
      <SharedMeetingChatPanel
        isOpen={isOpen}
        onClose={onClose}
        messages={messages}
        isLoading={loading}
        hasNextPage={cursor !== null}
        isFetchingNextPage={fetchingOlder}
        onFetchNextPage={fetchOlder}
        currentUserId={guestUserId}
        currentUserName={guestName}
        participants={participants}
        onSendMessage={send}
        readOnlyActions
      />
      <MeetingChatNotification messages={messages} currentUserId={guestUserId} isChatOpen={isOpen} onOpenChat={onOpen} host={notificationHost} />
    </>
  )
}
