/**
 * What the backend's guest routes (`/public/meet/*`, rust/modules/meet/src/guest.rs)
 * answer, as the page reads it through the `/api/*` proxy. Parsed, not cast:
 * an answer of another shape is treated as a failed call.
 */
import { z } from 'zod'

const text = z
  .string()
  .nullish()
  .transform((value) => value ?? '')

/** `GET /meetings/{workspace}/{joinCode}`: what the landing page shows. */
export const meetingInfoSchema = z.object({
  meetingId: z.string(),
  title: text,
  scheduledStart: z.string().nullish(),
  scheduledEnd: z.string().nullish(),
  status: z.enum(['scheduled', 'active', 'completed', 'cancelled']).catch('scheduled'),
  organizerName: text,
  workspaceName: z.string().nullish(),
  hasActiveSession: z.boolean().catch(false),
  attendees: z
    .array(z.object({ name: text, avatar: z.string().nullish() }))
    .catch([]),
  attendeeCount: z.number().int().nonnegative().catch(0),
  waitingRoom: z.boolean().catch(false),
})
export type MeetingInfo = z.infer<typeof meetingInfoSchema>

/** The meeting's host controls; the room reads the switches (booleans), the rest is ignored. */
const hostControlsSchema = z
  .record(z.string(), z.unknown())
  .transform((record) =>
    Object.fromEntries(Object.entries(record).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean')),
  )
  .catch({})

const joinedSchema = z.object({
  status: z.literal('joined'),
  meetingId: z.string(),
  sessionId: z.string(),
  meetingTitle: text,
  authToken: z.string().min(1),
  guestToken: z.string().min(1),
  guestUserId: z.string().min(1),
  videoProvider: z.enum(['realtimekit', 'livekit']).catch('realtimekit'),
  videoUrl: z.string().nullish(),
  waitingRoom: z.boolean().catch(false),
  hostControls: hostControlsSchema,
})

/** `POST /meetings/{workspace}/{joinCode}/join`. */
export const joinResultSchema = z.discriminatedUnion('status', [
  joinedSchema,
  z.object({ status: z.literal('waiting'), reason: z.enum(['not_started', 'host_must_join_first']).catch('not_started') }),
  z.object({ status: z.literal('removed') }),
  z.object({ status: z.literal('ended') }),
])
export type JoinResult = z.infer<typeof joinResultSchema>
export type JoinedSession = z.infer<typeof joinedSchema>
export type HostControlSwitches = JoinedSession['hostControls']

const attachmentSchema = z.object({
  id: z.string(),
  fileName: z.string().nullish(),
  name: z.string().nullish(),
  fileSize: z.number().nullish(),
  size: z.number().nullish(),
  mimeType: z.string().nullish(),
  type: z.string().nullish(),
  url: z.string().nullish(),
})
export type MessageAttachment = z.infer<typeof attachmentSchema>

/** A meeting chat message, as the messages routes return it. */
export const messageSchema = z.object({
  id: z.string(),
  authorId: text,
  authorName: text,
  authorAvatar: z.string().nullish(),
  content: text,
  htmlContent: z.string().nullish(),
  type: z.string().nullish(),
  createdAt: z.string(),
  pinnedAt: z.string().nullish(),
  attachments: z.array(attachmentSchema).nullish(),
})
export type MeetingMessage = z.infer<typeof messageSchema>

/** `GET /messages`: newest first. */
export const messagePageSchema = z.object({
  messages: z.array(messageSchema),
  hasMore: z.boolean().catch(false),
  nextCursor: z.string().nullish(),
})
export type MessagePage = z.infer<typeof messagePageSchema>

/** A frame of the meeting chat socket (`/ws/chat/meet_<meetingId>`). */
export const chatFrameSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('message'),
    id: z.string(),
    content: text,
    htmlContent: z.string().nullish(),
    senderId: text,
    senderName: text,
    senderAvatar: z.string().nullish(),
    attachments: z.array(attachmentSchema).nullish(),
    ts: z.number().nullish(),
  }),
  z.object({ type: z.literal('message:deleted'), id: z.string() }),
])
export type ChatFrame = z.infer<typeof chatFrameSchema>

/** The backend's error envelope. */
export const errorEnvelopeSchema = z.object({
  error: z.object({ code: z.string(), message: z.string().optional() }),
})
