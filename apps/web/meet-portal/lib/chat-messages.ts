/**
 * The meeting chat's messages as the shared chat panel shows them: the
 * stored ones (the messages routes) and the live frames of the socket.
 */
import type { ChatMessage, ChatMessageAttachment } from '@weldsuite/weldmeet-ui'
import type { ChatFrame, MeetingMessage, MessageAttachment } from '@/lib/contract'

/** The attachments a message can show: the ones with an address. */
function toAttachments(list: readonly MessageAttachment[] | null | undefined): ChatMessageAttachment[] | undefined {
  const shown = (list ?? []).flatMap((a) =>
    a.url
      ? [{ id: a.id, fileName: a.fileName ?? a.name ?? '', fileSize: a.fileSize ?? a.size ?? 0, mimeType: a.mimeType ?? a.type ?? 'application/octet-stream', url: a.url }]
      : [],
  )
  return shown.length > 0 ? shown : undefined
}

/** A stored message as the chat panel shows it. */
export function toChatMessage(m: MeetingMessage): ChatMessage {
  return {
    id: m.id,
    authorId: m.authorId,
    authorName: m.authorName,
    authorAvatar: m.authorAvatar ?? null,
    content: m.content,
    htmlContent: m.htmlContent ?? null,
    type: m.type ?? 'message',
    createdAt: m.createdAt,
    pinnedAt: m.pinnedAt ?? null,
    attachments: toAttachments(m.attachments),
  }
}

/** A live frame's message, or null when it is not a new message. */
function frameMessage(frame: ChatFrame): ChatMessage | null {
  if (frame.type !== 'message') return null
  return {
    id: frame.id,
    authorId: frame.senderId,
    authorName: frame.senderName,
    authorAvatar: frame.senderAvatar ?? null,
    content: frame.content,
    htmlContent: frame.htmlContent ?? null,
    type: 'message',
    createdAt: new Date(frame.ts ?? Date.now()).toISOString(),
    attachments: toAttachments(frame.attachments),
  }
}

/** Applies a live frame to the list: a new message once, a deleted one gone. */
export function applyChatFrame(messages: ChatMessage[], frame: ChatFrame, selfId: string): ChatMessage[] {
  if (frame.type === 'message:deleted') return messages.filter((m) => m.id !== frame.id)
  // Our own messages come back from the send call.
  if (frame.senderId === selfId) return messages
  const message = frameMessage(frame)
  return message && !messages.some((m) => m.id === message.id) ? [...messages, message] : messages
}

/** Older messages (a page of history) put before the ones the chat holds; one the chat already has keeps its copy and its place. */
export function withOlder(older: readonly ChatMessage[], current: readonly ChatMessage[]): ChatMessage[] {
  const held = new Set(current.map((m) => m.id))
  return [...older.filter((m) => !held.has(m.id)), ...current]
}
