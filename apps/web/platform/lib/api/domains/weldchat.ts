/**
 * WeldChat domain types.
 *
 * Request shapes shared by the WeldChat UI and `hooks/queries/use-weldchat-queries.ts`,
 * which talks to app-api directly via `useAppApiClient()`.
 *
 * This module used to also export a `weldchatWorkerApi` transport bound to the
 * obsolete api-worker. W5b ported that behaviour into app-api's channel services
 * and rewrote the hooks against them, leaving the transport module-private and
 * unreferenced; it was removed in W5c. The types below are the live surface.
 */

// ============================================================================
// Request Types
// ============================================================================

export interface CreateChannelRequest {
  name: string;
  description?: string;
  topic?: string;
  type?: 'public' | 'private';
  icon?: string;
  memberIds?: string[];
  /** Workspace agent ids (`agt_*`) to add as channel members. */
  agentIds?: string[];
  agentReplyPolicy?: 'mentions' | 'always' | 'none';
  agentMaxHops?: number;
}

export interface UpdateChannelRequest {
  name?: string;
  description?: string;
  topic?: string;
  icon?: string;
  voiceCallsEnabled?: boolean;
  videoCallsEnabled?: boolean;
  threadsEnabled?: boolean;
  attachmentsEnabled?: boolean;
  reactionsEnabled?: boolean;
  slowModeSeconds?: number;
  agentReplyPolicy?: 'mentions' | 'always' | 'none';
  agentMaxHops?: number;
}

export interface SendMessageRequest {
  content: string;
  htmlContent?: string;
  type?: 'message' | 'system';
  parentId?: string;
  attachments?: Array<{
    id: string;
    fileName: string;
    fileSize: number;
    mimeType: string;
    url: string;
    thumbnailUrl?: string;
    // Clip-specific fields (optional)
    clipType?: 'audio' | 'video' | 'screen';
    durationSeconds?: number;
    transcript?: { status: 'pending' | 'processing' | 'completed' | 'failed' };
  }>;
  mentions?: string[];
  /** Structured data a client attaches to a message, e.g. `{ weldmerge: { kind, issueId } }` for a card shared with /merge. */
  metadata?: Record<string, unknown>;
  /**
   * Discord-style inline reply: the message this one answers. Unlike
   * `parentId` it doesn't open a thread — the reply stays where it was written
   * and the server stores a quote of the target in `metadata.replyTo`.
   */
  replyToId?: string;
  /** Ping the author of `replyToId` (server default: true). */
  replyMention?: boolean;
  /** Makes the message a poll: `content` is the question. */
  poll?: { options: Array<{ text: string; description?: string }>; multiple?: boolean };
}

export interface CreateDmRequest {
  userIds: string[];
}

export interface SetUserStatusRequest {
  status: 'online' | 'busy' | 'away' | 'dnd' | 'offline';
  statusText?: string;
  statusEmoji?: string;
  expiresAt?: string;
}
