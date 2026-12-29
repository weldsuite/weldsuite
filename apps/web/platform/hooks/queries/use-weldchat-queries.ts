/**
 * WeldChat TanStack Query Hooks
 *
 * Query key factory and hooks for all chat operations.
 *
 * Every hook targets app-api (`useAppApiClient().getClient()`, raw paths with no
 * `/api` prefix — the client prepends it). The legacy api-worker client hook is
 * gone from this file: the behaviour its handlers
 * carried — creator auto-join, member fan-out, memberCount denorm, realtime
 * publishes, bookmark join hydration, read receipts, forwarding — now lives in
 * app-api's channel services, so the routes are real ports rather than
 * near-miss CRUD. See W5b of `.claude/open-source-plan.md`.
 */

import { SHELL_QUERY_STALE_TIME_MS } from '@/lib/query-client';
import { getTranslations } from '@/lib/i18n';
import { useEffect } from 'react';
import { useQuery, useMutation, useQueryClient, useInfiniteQuery, keepPreviousData, type QueryClient, type QueryKey, type InfiniteData } from '@tanstack/react-query';
import { useAuth, useUser } from '@/lib/auth';
import { useCurrentUserAvatar } from '@/hooks/use-member-avatar';
import { toast } from 'sonner';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { weldchatExtrasKeys } from './use-weldchat-extras-queries';
import { isApiError } from '@weldsuite/api-client';
import { isModuleOffered } from '@/lib/edition';
import { refreshAfterDelete } from '@/lib/refresh-after-delete';
import { isInvitationPendingError } from '@/app/weldchat/lib/dm-availability';
import { newPoll, readMessagePoll, withVote } from '@/app/weldchat/lib/message-poll';
import type { CreateChannelRequest, UpdateChannelRequest, SendMessageRequest, CreateDmRequest } from '@/lib/api/domains/weldchat';
import type {
  RecordChatCallerState,
  RecordChatFilter,
  RecordChatSort,
  RecordChatTypeSummary,
} from '@weldsuite/app-api-client/schemas/chat-entity-channels';
// The client's own union: the base record types and WeldBooks' six (edition feature `books-questions`).
import type { RecordChatType } from '@/app/weldchat/lib/record-chat-types';

/** app-api list envelope — `{ data, pagination }` with an opaque cursor. */
interface ListEnvelope<T> {
  data: T[];
  pagination: { totalCount: number; hasMore: boolean; cursor: string | null };
}

/** Max rows app-api will return for a single list request. */
const MAX_PAGE = 100;

// ============================================================================
// Message Cache Shapes
// ============================================================================

/**
 * Chat message attachment. Extra server fields pass through untyped via the
 * index signature — only the fields the cache-merge helpers below touch are
 * modeled.
 */
export interface ChatAttachment {
  id: string;
  fileName?: string;
  /** Legacy fallback for `fileName` on older server payloads. */
  name?: string;
  fileSize?: number;
  /** Legacy fallback for `fileSize` on older server payloads. */
  size?: number;
  mimeType?: string;
  url?: string;
  thumbnailUrl?: string;
  clipType?: 'audio' | 'video' | 'screen';
  durationSeconds?: number;
  transcript?: Record<string, unknown>;
  [key: string]: unknown;
}

/**
 * Chat message row, as returned by `/channels/:id/messages` and stored in the
 * `useMessages()` infinite-query cache. Extra server fields (isEdited,
 * isPinned, forwardedFrom, …) pass through untyped via the index signature —
 * only the fields the optimistic-update/cache-merge helpers below touch are
 * modeled explicitly.
 */
export interface ChatMessage {
  id: string;
  channelId?: string;
  content?: string;
  htmlContent?: string;
  authorId?: string;
  authorName?: string;
  authorAvatar?: string | null;
  type?: 'message' | 'system';
  parentId?: string;
  attachments?: ChatAttachment[];
  mentions?: string[];
  reactions?: Record<string, string[]>;
  threadReplyCount?: number;
  threadLastReplyAt?: string | null;
  lastReplyAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
  _optimistic?: boolean;
  [key: string]: unknown;
}

/** A single page of `useMessages()`'s infinite query. */
interface MessagesPage {
  data?: {
    messages?: ChatMessage[];
    hasMore?: boolean;
    nextCursor?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

/** The full `useMessages()` cache entry, as read/written by `setQueryData`. */
type MessagesCache = InfiniteData<MessagesPage, string | undefined>;

/**
 * Channel row shape used by the section-assignment helpers below. Extra
 * server fields (name, memberCount, …) pass through untyped via the index
 * signature — only the fields those helpers touch are modeled.
 */
export interface ChatChannel {
  id: string;
  type?: string;
  name?: string;
  topic?: string | null;
  description?: string | null;
  icon?: string | null;
  memberCount?: number;
  /** Archived for everyone: nobody can post in it. */
  isArchived?: boolean;
  /** A record chat the user archived for themselves only; posting still works. */
  isArchivedForMe?: boolean;
  isMuted?: boolean;
  isPrivate?: boolean;
  voiceCallsEnabled?: boolean;
  videoCallsEnabled?: boolean;
  createdBy?: string;
  createdAt?: string;
  sectionId?: string | null;
  entityType?: string;
  entityId?: string | null;
  entityDisplayName?: string | null;
  lastMessageAt?: string | null;
  lastReadAt?: string | null;
  unreadMentionCount?: number;
  [key: string]: unknown;
}

/**
 * Chat section row. Extra server fields pass through untyped via the index
 * signature — only `id`/`position`, which the reorder/create helpers below
 * touch, are modeled.
 */
interface ChatSection {
  id: string;
  position?: number;
  [key: string]: unknown;
}

/** Channel-membership row, as `/channels/:id/members` projects it. */
export interface ChatChannelMember {
  id: string;
  userId: string;
  name?: string;
  email?: string;
  picture?: string;
  role?: string;
  memberType?: string;
  agentIcon?: string;
  workspaceMemberType?: string;
  [key: string]: unknown;
}

/** DM channel row, as `/chat-dm` projects it — a channel row with DM-specific fields. */
interface ChatDm extends ChatChannel {
  otherMembers?: ChatChannelMember[];
  [key: string]: unknown;
}

/** Bookmark row, as `/chat-bookmarks` left-joins it (message + channel hydrated in). */
export interface ChatBookmark {
  id: string;
  messageId: string;
  channelId: string;
  channelType?: string | null;
  messageContent?: string | null;
  messageAuthorId?: string | null;
  messageAuthorName?: string | null;
  messageAuthorAvatar?: string | null;
  messageCreatedAt?: string | null;
  channelName?: string | null;
  note?: string;
  [key: string]: unknown;
}

// ============================================================================
// Query Key Factory
// ============================================================================

export const weldchatKeys = {
  all: ['weldchat'] as const,
  channels: () => [...weldchatKeys.all, 'channels'] as const,
  channelDetail: (id: string) => [...weldchatKeys.channels(), id] as const,
  messages: (channelId: string) => [...weldchatKeys.all, 'messages', channelId] as const,
  threads: (channelId: string) => [...weldchatKeys.all, 'thread', channelId] as const,
  threadMessages: (channelId: string, parentId: string) => [...weldchatKeys.threads(channelId), parentId] as const,
  message: (messageId: string) => [...weldchatKeys.all, 'message', messageId] as const,
  pinnedMessages: (channelId: string) => [...weldchatKeys.all, 'pinned', channelId] as const,
  members: (channelId: string) => [...weldchatKeys.all, 'members', channelId] as const,
  dms: () => [...weldchatKeys.all, 'dms'] as const,
  dmByUser: (userId: string) => [...weldchatKeys.all, 'dm-user', userId] as const,
  bookmarks: () => [...weldchatKeys.all, 'bookmarks'] as const,
  statuses: () => [...weldchatKeys.all, 'statuses'] as const,
  search: (query: string) => [...weldchatKeys.all, 'search', query] as const,
  workspaceMembers: () => [...weldchatKeys.all, 'workspace-members'] as const,
  readReceipts: (channelId: string) => [...weldchatKeys.all, 'read-receipts', channelId] as const,
  sections: () => [...weldchatKeys.all, 'sections'] as const,
  activeCall: (channelId: string) => [...weldchatKeys.all, 'active-call', channelId] as const,
  callDetail: (callId: string) => [...weldchatKeys.all, 'call', callId] as const,
  clipTranscript: (channelId: string, messageId: string) => [...weldchatKeys.all, 'clip-transcript', channelId, messageId] as const,
  recordChats: () => [...weldchatKeys.all, 'record-chats'] as const,
  recordChatLists: () => [...weldchatKeys.recordChats(), 'list'] as const,
  recordChatList: (type: RecordChatType | undefined, filter: RecordChatFilter, search: string, sort: RecordChatSort) =>
    [...weldchatKeys.recordChatLists(), type ?? 'all', filter, search, sort] as const,
  recordChatSummary: () => [...weldchatKeys.recordChats(), 'summary'] as const,
};

// ============================================================================
// Real-Time Cache Merge Utilities
// ============================================================================

/** Cache shape of `useThreadMessages()` — replies, oldest first. */
interface ThreadCache {
  data?: ChatMessage[];
  [key: string]: unknown;
}

/**
 * Thread-reply ids already counted into a parent's `threadReplyCount`.
 *
 * A reply reaches the cache twice for its sender — once from the send
 * mutation's `onSuccess`, once from the realtime echo — and only one of those
 * may bump the count. Bounded so a long session can't grow it without limit.
 */
const countedThreadReplyIds = new Set<string>();
const MAX_COUNTED_REPLY_IDS = 500;

function markThreadReplyCounted(replyId: string): boolean {
  if (countedThreadReplyIds.has(replyId)) return false;
  countedThreadReplyIds.add(replyId);
  if (countedThreadReplyIds.size > MAX_COUNTED_REPLY_IDS) {
    const oldest = countedThreadReplyIds.values().next().value;
    if (oldest !== undefined) countedThreadReplyIds.delete(oldest);
  }
  return true;
}

/** Test seam: forget which thread replies were already counted. */
export function resetThreadReplyCountTracking() {
  countedThreadReplyIds.clear();
}

/**
 * True when the message is a reply inside a thread. The channel timeline
 * (`GET /channels/:id/messages`) only ever holds top-level messages — the server
 * filters `parent_id IS NULL` — so a reply must never be written into it.
 */
export function isThreadReply(message: Pick<ChatMessage, 'parentId'>): boolean {
  return !!message.parentId;
}

/**
 * Add a thread reply to the thread's cache (when that thread has been loaded)
 * and bump the parent's reply count in the channel timeline (when the parent is
 * cached). Deduplicates by id and swaps out the matching optimistic row,
 * mirroring what `mergeMessageIntoCache` does for top-level messages.
 */
function mergeThreadReplyIntoCache(
  queryClient: QueryClient,
  channelId: string,
  reply: ChatMessage,
) {
  const parentId = reply.parentId;
  if (!parentId) return;

  queryClient.setQueryData<ThreadCache>(weldchatKeys.threadMessages(channelId, parentId), (old) => {
    // Thread never opened/loaded: nothing to keep in sync, the first load
    // fetches the replies from the server.
    if (!old?.data) return old;

    if (old.data.some((m) => m.id === reply.id)) {
      return {
        ...old,
        data: old.data.map((m) => (m.id === reply.id ? { ...m, ...reply, _optimistic: undefined } : m)),
      };
    }
    const withoutOptimistic = old.data.filter((m) => !m._optimistic || m.content !== reply.content);
    return { ...old, data: [...withoutOptimistic, reply] };
  });

  const messagesKey = weldchatKeys.messages(channelId);
  const cached = queryClient.getQueryData<MessagesCache>(messagesKey);
  const parentCached = cached?.pages?.some((p) => p?.data?.messages?.some((m) => m.id === parentId));
  if (!parentCached || !markThreadReplyCounted(reply.id)) return;

  queryClient.setQueryData<MessagesCache>(messagesKey, (old) => {
    if (!old?.pages) return old;
    return {
      ...old,
      pages: old.pages.map((p) => ({
        ...p,
        data: {
          ...p.data,
          messages: p.data?.messages?.map((m) =>
            m.id === parentId
              ? {
                  ...m,
                  threadReplyCount: (m.threadReplyCount ?? 0) + 1,
                  threadLastReplyAt: reply.createdAt ?? m.threadLastReplyAt,
                }
              : m,
          ),
        },
      })),
    };
  });
}

/**
 * Insert a new real-time message into the infinite query cache.
 * Deduplicates by id (replaces optimistic messages).
 *
 * Thread replies (`parentId` set) are NOT inserted into the channel timeline:
 * they go to the thread's own cache and bump the parent's `threadReplyCount`.
 */
export function mergeMessageIntoCache(
  queryClient: QueryClient,
  channelId: string,
  message: ChatMessage,
) {
  if (isThreadReply(message)) {
    mergeThreadReplyIntoCache(queryClient, channelId, message);
    return;
  }

  queryClient.setQueryData<MessagesCache>(weldchatKeys.messages(channelId), (old) => {
    if (!old?.pages) return old;

    // Check for duplicates across all pages
    for (const page of old.pages) {
      const messages = page?.data?.messages;
      if (messages?.some((m) => m.id === message.id)) {
        // Already exists — replace it (handles optimistic → real swap)
        return {
          ...old,
          pages: old.pages.map((p) => ({
            ...p,
            data: {
              ...p.data,
              messages: p.data?.messages?.map((m) =>
                m.id === message.id ? { ...m, ...message, _optimistic: undefined } : m,
              ),
            },
          })),
        };
      }
    }

    // Remove any optimistic message with matching content (best-effort dedup)
    const newPages = old.pages.map((p, idx) => {
      if (idx !== 0) return p;
      const messages = p.data?.messages?.filter(
        (m) => !m._optimistic || m.content !== message.content,
      ) ?? [];
      return {
        ...p,
        data: { ...p.data, messages: [message, ...messages] },
      };
    });

    return { ...old, pages: newPages };
  });
}

/**
 * Update a message's fields across all pages in the cache.
 */
export function updateMessageInCache(
  queryClient: QueryClient,
  channelId: string,
  messageId: string,
  updates: Record<string, unknown>,
) {
  queryClient.setQueryData<MessagesCache>(weldchatKeys.messages(channelId), (old) => {
    if (!old?.pages) return old;
    return {
      ...old,
      pages: old.pages.map((p) => ({
        ...p,
        data: {
          ...p.data,
          messages: p.data?.messages?.map((m) =>
            m.id === messageId ? { ...m, ...updates } : m,
          ),
        },
      })),
    };
  });
  // The message may be a reply in an open thread.
  queryClient.setQueriesData<ThreadCache>({ queryKey: weldchatKeys.threads(channelId) }, (old) =>
    old?.data?.some((m) => m.id === messageId)
      ? { ...old, data: old.data.map((m) => (m.id === messageId ? { ...m, ...updates } : m)) }
      : old,
  );
}

/**
 * Mark a message as deleted across all pages in the cache.
 */
export function removeMessageFromCache(
  queryClient: QueryClient,
  channelId: string,
  messageId: string,
) {
  queryClient.setQueryData<MessagesCache>(weldchatKeys.messages(channelId), (old) => {
    if (!old?.pages) return old;
    return {
      ...old,
      pages: old.pages.map((p) => ({
        ...p,
        data: {
          ...p.data,
          messages: p.data?.messages?.filter((m) => m.id !== messageId),
        },
      })),
    };
  });
}

// ============================================================================
// Channel Queries
// ============================================================================

/**
 * `enabled` lets always-mounted callers (the shell sidebar) skip the request
 * while WeldChat is not installed or licensed for the workspace.
 */
/** Most pages `fetchChannelList` follows, so a cursor that never ends cannot loop forever. */
const MAX_CHANNEL_PAGES = 20;

/**
 * Every public and private channel the caller can see: the sidebar, sections
 * and channel pickers all read this list. DMs (`/chat-dm`) and record chats are
 * listed elsewhere, so the server leaves them out and they cannot use up a
 * page. Follows the cursor, so nothing drops off for a user in many channels.
 * Shared with the WeldChat prefetch, which fills the same cache entry.
 */
export async function fetchChannelList(client: {
  get: <T>(url: string) => Promise<T>;
}): Promise<ListEnvelope<ChatChannel>> {
  const data: ChatChannel[] = [];
  let cursor: string | null = null;
  let totalCount = 0;
  for (let page = 0; page < MAX_CHANNEL_PAGES; page++) {
    const qs = new URLSearchParams({ types: 'public,private', limit: String(MAX_PAGE) });
    if (cursor) qs.set('cursor', cursor);
    const res = await client.get<ListEnvelope<ChatChannel>>(`/channels?${qs.toString()}`);
    data.push(...(res?.data ?? []));
    totalCount = res?.pagination?.totalCount ?? data.length;
    cursor = res?.pagination?.hasMore ? res.pagination.cursor : null;
    if (!cursor) break;
  }
  return { data, pagination: { totalCount, hasMore: cursor !== null, cursor } };
}

export function useChannels(enabled = true) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: weldchatKeys.channels(),
    queryFn: async () => fetchChannelList(await getClient()),
    enabled,
  });
}

/**
 * Options for a caller that must know whether a conversation still exists right
 * now (the persisted cache can be a day old): it refetches on mount without
 * retries, so `isFetchedAfterMount` settles quickly on a 404.
 */
export interface FreshCheckOptions {
  fresh?: boolean;
}

const freshCheck = (fresh: boolean | undefined) =>
  fresh ? { retry: false, refetchOnMount: 'always' as const } : {};

/**
 * The channel no longer exists: `GET /channels/:id` answers 404 once it is
 * deleted. TanStack Query keeps the last good `data` after a failed refetch, so
 * a page must check this rather than `data` alone.
 */
export function isChannelGoneError(error: unknown): boolean {
  return isApiError(error) && error.status === 404;
}

export function useChannel(channelId: string, { fresh }: FreshCheckOptions = {}) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: weldchatKeys.channelDetail(channelId),
    queryFn: async () => {
      const client = await getClient();
      return client.get<{ data: ChatChannel }>(`/channels/${channelId}`);
    },
    enabled: !!channelId,
    // A deleted channel stays deleted: settle on the 404 instead of retrying it.
    retry: (failureCount, error) => !isChannelGoneError(error) && failureCount < 3,
    ...freshCheck(fresh),
  });
}

/**
 * Create a channel.
 *
 * `POST /api/channels` is now service-backed: the creator is auto-joined as
 * owner, `memberIds` are honoured, a public channel fans out to every internal
 * workspace member, `memberCount` is denormalised and every member gets a
 * `channel_new` push. Returns the full channel row in `data`.
 */
export function useCreateChannel() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async (data: CreateChannelRequest) => {
      const client = await getClient();
      return client.post<{ data: ChatChannel }>('/channels', data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.channels() });
    },
  });
}

export function useUpdateChannel() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async ({ channelId, ...data }: UpdateChannelRequest & { channelId: string }) => {
      const client = await getClient();
      return client.patch<{ data: ChatChannel }>(`/channels/${channelId}`, data);
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.channels() });
      queryClient.invalidateQueries({ queryKey: weldchatKeys.channelDetail(variables.channelId) });
    },
  });
}

// Removed with the api-worker phase-out: useChannelRoleLinks /
// useUpdateChannelRoleLinks. Both were unexported and unreferenced, and both
// pointed at the legacy `/chat/channels/:id/roles` surface. The channel↔role
// link model itself still lives server-side (chatChannelRoleLinks +
// services/weldchat-role-links on api-worker); if the UI ever wants it back it
// needs a real app-api port, not these stubs. See the W5b report.

export function useDeleteChannel() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async (channelId: string) => {
      const client = await getClient();
      return client.delete<unknown>(`/channels/${channelId}`);
    },
    onSuccess: (_data, channelId) => {
      // Forget the deleted channel before the lists refetch: `/weldchat` must
      // not pick it as the default channel from the stale list, and its cached
      // detail must not keep an open page showing it (a refetch would 404).
      queryClient.setQueryData<ListEnvelope<ChatChannel>>(weldchatKeys.channels(), (prev) =>
        prev?.data ? { ...prev, data: prev.data.filter((c) => c.id !== channelId) } : prev,
      );
      // The lists refresh without the channel's own queries (the open page
      // would refetch the deleted channel and get 404s until it navigates away).
      // Saved messages from it are gone with it (the server drops them too).
      // DMs are chat channels too and the sidebar deletes them through this
      // same mutation, so their list refreshes as well.
      refreshAfterDelete(queryClient, channelId, [weldchatKeys.bookmarks(), weldchatKeys.channels(), weldchatKeys.dms()]);
    },
  });
}

// ============================================================================
// Read Receipt Queries
// ============================================================================

/**
 * Per-message read data, grouped `{ [messageId]: readers[] }`.
 *
 * Fed by the per-message `chat_message_reads` rows that `POST /channels/:id/read`
 * writes — both halves were ported together, since receipts are empty without
 * the write side.
 */
export function useReadReceipts(channelId: string) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: weldchatKeys.readReceipts(channelId),
    queryFn: async () => {
      const client = await getClient();
      return client.get<{ data: Record<string, unknown> }>(`/channels/${channelId}/read-receipts`);
    },
    enabled: !!channelId,
    staleTime: 30000,
  });
}

/** `POST /channels/:id/read` answer. */
export interface MarkChannelReadResult {
  channelId: string;
  lastReadAt: string;
  lastReadMessageId: string | null;
  /** Where the caller had read up to before this call; null if never. */
  previousLastReadAt?: string | null;
}

export function useMarkChannelAsRead() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async (channelId: string) => {
      const client = await getClient();
      return client.post<{ data: MarkChannelReadResult }>(`/channels/${channelId}/read`);
    },
    onSuccess: (res, channelId) => {
      // DMs live in their own list; both feed the sidebar's bold/unread state.
      queryClient.invalidateQueries({ queryKey: weldchatKeys.channels() });
      queryClient.invalidateQueries({ queryKey: weldchatKeys.dms() });
      queryClient.invalidateQueries({ queryKey: weldchatKeys.readReceipts(channelId) });
      // The server read the channel's mentions and missed calls with it.
      void queryClient.invalidateQueries({ queryKey: weldchatExtrasKeys.activity() });
      // Record chats have their own lists: clear the row's unread state now, and
      // let the group header counts catch up.
      if (isCachedRecordChat(queryClient, channelId)) {
        patchRecordChatLists(queryClient, channelId, {
          lastReadAt: res?.data?.lastReadAt ?? new Date().toISOString(),
          unreadMentionCount: 0,
        });
        queryClient.invalidateQueries({ queryKey: weldchatKeys.recordChatSummary() });
      }
    },
  });
}

/** Reads a thread's replies in Activity; the channel's own read marker stays. */
export function useMarkThreadAsRead() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async ({ channelId, messageId }: { channelId: string; messageId: string }) => {
      const client = await getClient();
      return client.post<unknown>(`/channels/${channelId}/read`, { threadParentMessageId: messageId });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: weldchatExtrasKeys.activity() });
    },
  });
}

// ============================================================================
// Message Queries
// ============================================================================

export function useMessages(channelId: string) {
  const { getClient } = useAppApiClient();
  return useInfiniteQuery({
    queryKey: weldchatKeys.messages(channelId),
    queryFn: async ({ pageParam }) => {
      const client = await getClient();
      const qs = new URLSearchParams();
      if (pageParam) qs.set('before', pageParam);
      qs.set('limit', '50');
      const query = qs.toString();
      return client.get<MessagesPage>(`/channels/${channelId}/messages${query ? '?' + query : ''}`);
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage: MessagesPage) => {
      const inner = lastPage?.data;
      if (!inner?.messages?.length || !inner.hasMore) return undefined;
      return inner.nextCursor ?? undefined;
    },
    enabled: !!channelId,
  });
}

/**
 * Thread replies for a parent message.
 *
 * app-api serves these off the flat message list (`?parentId=`) and orders
 * newest-first; the legacy route ordered oldest-first and returned every reply.
 * Both deltas are normalised here so consumers see the exact shape they always
 * did: `{ data: replies }`, oldest reply first. Capped at app-api's 100-row
 * ceiling (the legacy route was unbounded) — threads longer than that truncate.
 */
export function useThreadMessages(channelId: string, parentId: string) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: weldchatKeys.threadMessages(channelId, parentId),
    queryFn: async () => {
      const client = await getClient();
      const qs = new URLSearchParams({
        channelId,
        parentId,
        limit: String(MAX_PAGE),
      });
      const res = await client.get<ListEnvelope<ChatMessage>>(`/chat-messages?${qs.toString()}`);
      const replies = [...(res.data ?? [])].sort(
        (a, b) => new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime(),
      );
      return { data: replies };
    },
    enabled: !!channelId && !!parentId,
  });
}

/** A single message by id — used to show a thread's parent at the top of the thread pane. */
export function useChatMessage(messageId: string) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: weldchatKeys.message(messageId),
    queryFn: async () => {
      const client = await getClient();
      return client.get<{ data: ChatMessage }>(`/chat-messages/${messageId}`);
    },
    enabled: !!messageId,
  });
}

export function usePinnedMessages(channelId: string) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: weldchatKeys.pinnedMessages(channelId),
    queryFn: async () => {
      const client = await getClient();
      return client.get<{ data: ChatMessage[] }>(`/chat-messages/pinned?channelId=${encodeURIComponent(channelId)}`);
    },
    enabled: !!channelId,
  });
}

export function useSendMessage() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  const { userId } = useAuth();
  const { user } = useUser();
  const selfAvatar = useCurrentUserAvatar();
  return useMutation({
     
    mutationFn: async ({
      channelId,
      _optimisticId,
      _replyPreview,
      ...data
    }: SendMessageRequest & {
      channelId: string;
      _optimisticId?: string;
      /** Quote shown on the optimistic message until the server row lands. */
      _replyPreview?: { messageId: string; authorName: string; content: string };
    }) => {
      const client = await getClient();
      return client.post<{ data: ChatMessage }>(`/channels/${channelId}/messages`, data);
    },
    onMutate: async (variables) => {
      const { channelId, _optimisticId } = variables;
      if (!_optimisticId || !userId) return;

      const threadKey = variables.parentId
        ? weldchatKeys.threadMessages(channelId, variables.parentId)
        : null;
      await queryClient.cancelQueries({ queryKey: threadKey ?? weldchatKeys.messages(channelId) });

      const optimisticMessage: ChatMessage = {
        id: _optimisticId,
        channelId,
        content: variables.content,
        htmlContent: variables.htmlContent,
        authorId: userId,
        authorName: user?.fullName || user?.firstName || 'You',
        authorAvatar: selfAvatar ?? null,
        type: variables.type || 'message',
        parentId: variables.parentId,
        attachments: variables.attachments,
        mentions: variables.mentions,
        metadata:
          variables._replyPreview || variables.poll
            ? {
                ...(variables._replyPreview ? { replyTo: variables._replyPreview } : {}),
                ...(variables.poll ? { poll: newPoll(variables.poll) } : {}),
              }
            : undefined,
        reactions: {},
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        _optimistic: true,
      };

      // A thread reply belongs to the thread pane, never the channel timeline.
      if (threadKey) {
        queryClient.setQueryData<ThreadCache>(threadKey, (old) => {
          if (!old?.data) return old;
          return { ...old, data: [...old.data, optimisticMessage] };
        });
        return;
      }

      queryClient.setQueryData<MessagesCache>(weldchatKeys.messages(channelId), (old) => {
        if (!old?.pages) return old;
        const newPages = [...old.pages];
        const firstPage = newPages[0];
        newPages[0] = {
          ...firstPage,
          data: {
            ...firstPage.data,
            messages: [optimisticMessage, ...(firstPage.data?.messages ?? [])],
          },
        };
        return { ...old, pages: newPages };
      });
    },
    onSuccess: (response, variables) => {
      // Reconcile the optimistic (greyed, _optimistic) message with the row the
      // server actually persisted. WeldChat used to lean on the realtime echo
      // to do this, but the sender can't depend on receiving its own message
      // back over the socket — when that echo doesn't arrive the optimistic
      // message stays grey forever. mergeMessageIntoCache swaps it in by
      // content (and dedupes by id if the echo does arrive later).
      const message = response?.data;
      if (message?.id) {
        // Trust what we sent if the server row somehow omits the parent, so a
        // thread reply can never fall through into the channel timeline.
        const reconciled =
          variables.parentId && !message.parentId ? { ...message, parentId: variables.parentId } : message;
        mergeMessageIntoCache(queryClient, variables.channelId, reconciled);
      }
    },
    onError: (_error, variables) => {
      if (variables._optimisticId && variables.parentId) {
        queryClient.setQueryData<ThreadCache>(
          weldchatKeys.threadMessages(variables.channelId, variables.parentId),
          (old) => {
            if (!old?.data) return old;
            return { ...old, data: old.data.filter((m) => m.id !== variables._optimisticId) };
          },
        );
      } else if (variables._optimisticId) {
        queryClient.setQueryData<MessagesCache>(weldchatKeys.messages(variables.channelId), (old) => {
          if (!old?.pages) return old;
          return {
            ...old,
            pages: old.pages.map((p) => ({
              ...p,
              data: {
                ...p.data,
                messages: p.data?.messages?.filter((m) => m.id !== variables._optimisticId),
              },
            })),
          };
        });
      }
    },
    onSettled: (_data, _error, variables) => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.channels() });
      // The author gets no unread push for their own message; move the record
      // chat to the top of its group here.
      if (isCachedRecordChat(queryClient, variables.channelId)) {
        queryClient.invalidateQueries({ queryKey: weldchatKeys.recordChats() });
      }
      if (variables.parentId) {
        queryClient.invalidateQueries({ queryKey: weldchatKeys.threadMessages(variables.channelId, variables.parentId) });
        queryClient.invalidateQueries({ queryKey: weldchatKeys.message(variables.parentId) });
      }
    },
  });
}

export function useDeleteMessage() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async ({ messageId }: { channelId: string; messageId: string }) => {
      const client = await getClient();
      return client.delete<unknown>(`/chat-messages/${messageId}`);
    },
    onMutate: async (variables) => {
      const queryKey = weldchatKeys.messages(variables.channelId);
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<MessagesCache>(queryKey);
      removeMessageFromCache(queryClient, variables.channelId, variables.messageId);
      return { previous };
    },
    onError: (_err, variables, context) => {
      if (context?.previous) {
        queryClient.setQueryData(weldchatKeys.messages(variables.channelId), context.previous);
      }
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.messages(variables.channelId) });
    },
  });
}

export function useEditMessage() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async ({
      messageId,
      content,
    }: {
      channelId: string;
      messageId: string;
      content: string;
    }) => {
      const client = await getClient();
      return client.patch<{ data: ChatMessage }>(`/chat-messages/${messageId}`, { content });
    },
    onMutate: async (variables) => {
      const queryKey = weldchatKeys.messages(variables.channelId);
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<MessagesCache>(queryKey);
      updateMessageInCache(queryClient, variables.channelId, variables.messageId, {
        content: variables.content,
        isEdited: true,
      });
      return { previous };
    },
    onError: (_err, variables, context) => {
      if (context?.previous) {
        queryClient.setQueryData(weldchatKeys.messages(variables.channelId), context.previous);
      }
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.messages(variables.channelId) });
    },
  });
}

// ============================================================================
// Reaction Mutations
// ============================================================================

/**
 * Optimistically add/remove `userId`'s reaction for `emoji` on a message.
 * Removing the last reactor drops the emoji key entirely.
 */
function withReactionToggled(
  msg: ChatMessage,
  emoji: string,
  hasReacted: boolean,
  userId: string | null | undefined,
): ChatMessage {
  const reactions: Record<string, string[]> = { ...msg.reactions };
  const users = reactions[emoji] ? [...reactions[emoji]] : [];
  if (hasReacted) {
    reactions[emoji] = users.filter((id) => id !== userId);
    if (reactions[emoji].length === 0) delete reactions[emoji];
  } else {
    if (userId && !users.includes(userId)) users.push(userId);
    reactions[emoji] = users;
  }
  return { ...msg, reactions };
}

export function useToggleReaction() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  const { userId } = useAuth();
  return useMutation({
    mutationFn: async ({ messageId, emoji, hasReacted }: { channelId: string; messageId: string; emoji: string; hasReacted: boolean }) => {
      const client = await getClient();
      if (hasReacted) {
        return client.delete<unknown>(`/chat-messages/${messageId}/reactions/${encodeURIComponent(emoji)}`);
      }
      return client.post<unknown>(`/chat-messages/${messageId}/reactions`, { emoji });
    },
    onMutate: async (variables) => {
      const queryKey = weldchatKeys.messages(variables.channelId);
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<MessagesCache>(queryKey);
      queryClient.setQueryData<MessagesCache>(queryKey, (old) => {
        if (!old?.pages) return old;
        return {
          ...old,
          pages: old.pages.map((page) => {
            const messages = page?.data?.messages;
            if (!messages) return page;
            return {
              ...page,
              data: {
                ...page.data,
                messages: messages.map((msg) =>
                  msg.id === variables.messageId
                    ? withReactionToggled(msg, variables.emoji, variables.hasReacted, userId)
                    : msg,
                ),
              },
            };
          }),
        };
      });
      return { previous };
    },
    onError: (_err, variables, context) => {
      if (context?.previous) {
        queryClient.setQueryData(weldchatKeys.messages(variables.channelId), context.previous);
      }
    },
    onSettled: (_data, _err, variables) => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.messages(variables.channelId) });
    },
  });
}

// ============================================================================
// Poll Mutations
// ============================================================================

/** Sets your vote on a poll message: the options you choose, none to take it back. */
export function useVoteOnPoll() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  const { userId } = useAuth();
  return useMutation({
    mutationFn: async ({ messageId, optionIds }: {
      channelId: string;
      messageId: string;
      /** The thread the poll is in, if any. */
      parentId?: string;
      optionIds: string[];
    }) => {
      const client = await getClient();
      return client.put<unknown>(`/chat-messages/${messageId}/poll-vote`, { optionIds });
    },
    onMutate: async ({ channelId, messageId, parentId, optionIds }) => {
      const voted = (msg: ChatMessage): ChatMessage => {
        const poll = msg.id === messageId ? readMessagePoll(msg.metadata) : null;
        if (!poll || !userId) return msg;
        return { ...msg, metadata: { ...(msg.metadata as object), poll: withVote(poll, userId, optionIds) } };
      };
      if (parentId) {
        const threadKey = weldchatKeys.threadMessages(channelId, parentId);
        await queryClient.cancelQueries({ queryKey: threadKey });
        queryClient.setQueryData<ThreadCache>(threadKey, (old) =>
          old?.data ? { ...old, data: old.data.map(voted) } : old,
        );
        return;
      }
      const queryKey = weldchatKeys.messages(channelId);
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<MessagesCache>(queryKey, (old) => {
        if (!old?.pages) return old;
        return {
          ...old,
          pages: old.pages.map((page) => ({
            ...page,
            data: { ...page.data, messages: page.data?.messages?.map(voted) },
          })),
        };
      });
    },
    // Also what puts a refused vote back.
    onSettled: (_data, _error, { channelId, messageId, parentId }) => {
      void queryClient.invalidateQueries({
        queryKey: parentId ? weldchatKeys.threadMessages(channelId, parentId) : weldchatKeys.messages(channelId),
      });
      void queryClient.invalidateQueries({ queryKey: weldchatKeys.message(messageId) });
    },
  });
}

// ============================================================================
// Pin Mutations
// ============================================================================

export function usePinMessage() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async ({ messageId, expiresAt, notify }: { channelId: string; messageId: string; expiresAt?: string; notify?: boolean }) => {
      const client = await getClient();
      const body: { expiresAt?: string; notify?: boolean } = {};
      if (expiresAt) body.expiresAt = expiresAt;
      if (notify !== undefined) body.notify = notify;
      return client.post<unknown>(`/chat-messages/${messageId}/pin`, Object.keys(body).length > 0 ? body : undefined);
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.messages(variables.channelId) });
      queryClient.invalidateQueries({ queryKey: weldchatKeys.pinnedMessages(variables.channelId) });
    },
  });
}

export function useUnpinMessage() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async ({ messageId }: { channelId: string; messageId: string }) => {
      const client = await getClient();
      return client.delete<unknown>(`/chat-messages/${messageId}/pin`);
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.messages(variables.channelId) });
      queryClient.invalidateQueries({ queryKey: weldchatKeys.pinnedMessages(variables.channelId) });
    },
  });
}

/**
 * Forward a message into one or more channels.
 *
 * Ported to app-api as `POST /channels/:channelId/messages/:messageId/forward`
 * — the same path shape the legacy route was mounted at. The server keeps the
 * copy semantics (forwardedFrom snapshot pointing at the ORIGINAL message,
 * all-or-nothing target validation, auto-join of public targets), which is why
 * this can't be composed from the flat message CRUD client-side.
 */
export function useForwardMessage() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async ({
      sourceChannelId,
      sourceMessageId,
      targetChannelIds,
      comment,
      htmlComment,
    }: {
      sourceChannelId: string;
      sourceMessageId: string;
      targetChannelIds: string[];
      comment?: string;
      htmlComment?: string;
    }) => {
      const client = await getClient();
      return client.post<{ data: { forwarded: Array<{ channelId: string; messageId: string }> } }>(
        `/channels/${sourceChannelId}/messages/${sourceMessageId}/forward`,
        { targetChannelIds, comment, htmlComment },
      );
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.channels() });
      for (const targetChannelId of variables.targetChannelIds) {
        queryClient.invalidateQueries({ queryKey: weldchatKeys.messages(targetChannelId) });
      }
    },
  });
}

/**
 * "Mark unread from here".
 *
 * Behaviour fix, not just a port: `beforeMessageId` is now honoured. The legacy
 * api-worker read handler accepted the body and never looked at it, so this
 * action has been marking the channel fully READ — the exact opposite of what
 * the user asked for. app-api drops the read records from that message onwards
 * and rewinds the cursor to the message before it.
 */
export function useMarkChannelUnread() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async ({ channelId, beforeMessageId }: { channelId: string; beforeMessageId: string }) => {
      const client = await getClient();
      return client.post<unknown>(`/channels/${channelId}/read`, { beforeMessageId });
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.channels() });
      queryClient.invalidateQueries({ queryKey: weldchatKeys.messages(variables.channelId) });
    },
  });
}

// ============================================================================
// Member Queries
// ============================================================================

export function useChannelMembers(channelId: string) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: weldchatKeys.members(channelId),
    queryFn: async () => {
      const client = await getClient();
      return client.get<{ data: ChatChannelMember[] }>(`/channels/${channelId}/members`);
    },
    enabled: !!channelId,
  });
}

/**
 * Add members to a channel in one batch.
 *
 * `POST /api/channels/:channelId/members` is the real batch endpoint: it
 * honours `memberType` (agent invites stay agents and are id-validated), skips
 * existing members, keeps `chatChannels.memberCount` in step, and publishes
 * `member_joined` + `channel_new` so the channel appears in the invitee's
 * sidebar live. Batching the flat one-row-at-a-time CRUD route client-side
 * would leave the denormalised count drifting and other clients stale.
 */
export function useAddChannelMembers() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async ({
      channelId,
      userIds,
      memberType,
    }: {
      channelId: string;
      userIds: string[];
      memberType?: 'user' | 'agent';
    }) => {
      const client = await getClient();
      return client.post<unknown>(`/channels/${channelId}/members`, { userIds, memberType });
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.members(variables.channelId) });
      queryClient.invalidateQueries({ queryKey: weldchatKeys.channels() });
    },
  });
}

/**
 * Remove a member from a channel.
 *
 * Keyed by USER id — `DELETE /api/channel-members/:id` keys off the membership
 * ROW id, which this call site does not hold. The channel-scoped route also
 * decrements `chatChannels.memberCount` and publishes `member_left`.
 */
export function useRemoveChannelMember() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async ({ channelId, userId }: { channelId: string; userId: string }) => {
      const client = await getClient();
      return client.delete<unknown>(`/channels/${channelId}/members/${userId}`);
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.members(variables.channelId) });
      queryClient.invalidateQueries({ queryKey: weldchatKeys.channels() });
    },
  });
}

/**
 * Bring workspace agents into a channel (`POST /channels/:channelId/agents`).
 * Anyone in the channel who may use an agent can invite it; it then answers
 * when @mentioned there. Resolves to the ids that actually joined.
 */
export function useInviteChannelAgents() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async ({ channelId, agentIds }: { channelId: string; agentIds: string[] }) => {
      const client = await getClient();
      const res = await client.post<{ data: { addedAgentIds: string[] } }>(`/channels/${channelId}/agents`, {
        agentIds,
      });
      return res.data.addedAgentIds;
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.members(variables.channelId) });
    },
  });
}

/** Take an agent out of a channel (`DELETE /channels/:channelId/agents/:agentId`). */
export function useRemoveChannelAgent() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async ({ channelId, agentId }: { channelId: string; agentId: string }) => {
      const client = await getClient();
      return client.delete<unknown>(`/channels/${channelId}/agents/${agentId}`);
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.members(variables.channelId) });
    },
  });
}

// Removed with the api-worker phase-out: useJoinChannel / useLeaveChannel.
// Both were unexported and unreferenced. The endpoints they wrapped were ported
// and still exist — `POST /api/channels/:channelId/members/join` and
// `.../leave` — so re-adding a hook is a two-line job if the UI ever grows a
// browse-channels flow. See the W5b report.

/** Cached `useChannels()` / `useDmChannels()` list. */
type ChannelListCache = ListEnvelope<ChatChannel>;

interface ChannelCacheSnapshot {
  channels: ChannelListCache | undefined;
  dms: ChannelListCache | undefined;
  detail: { data: ChatChannel } | undefined;
  recordChats: RecordChatCacheSnapshot;
}

/**
 * Optimistically patch one channel in every cache that shows it (sidebar
 * channel list, DM list, record chat lists, channel detail) and return the
 * previous values so a failed mutation can restore them.
 */
async function patchChannelInCaches(
  queryClient: QueryClient,
  channelId: string,
  patch: Pick<ChatChannel, 'isMuted' | 'isArchived' | 'isArchivedForMe'>,
): Promise<ChannelCacheSnapshot> {
  const channelsKey = weldchatKeys.channels();
  const dmsKey = weldchatKeys.dms();
  const detailKey = weldchatKeys.channelDetail(channelId);
  await Promise.all([
    queryClient.cancelQueries({ queryKey: channelsKey, exact: true }),
    queryClient.cancelQueries({ queryKey: dmsKey, exact: true }),
    queryClient.cancelQueries({ queryKey: detailKey, exact: true }),
    queryClient.cancelQueries({ queryKey: weldchatKeys.recordChats() }),
  ]);
  const snapshot: ChannelCacheSnapshot = {
    channels: queryClient.getQueryData<ChannelListCache>(channelsKey),
    dms: queryClient.getQueryData<ChannelListCache>(dmsKey),
    detail: queryClient.getQueryData<{ data: ChatChannel }>(detailKey),
    recordChats: snapshotRecordChats(queryClient),
  };
  patchRecordChatLists(queryClient, channelId, patch);
  const patchList = (old: ChannelListCache | undefined) =>
    old?.data
      ? { ...old, data: old.data.map((ch) => (ch.id === channelId ? { ...ch, ...patch } : ch)) }
      : old;
  queryClient.setQueryData<ChannelListCache>(channelsKey, patchList);
  queryClient.setQueryData<ChannelListCache>(dmsKey, patchList);
  queryClient.setQueryData<{ data: ChatChannel }>(detailKey, (old) =>
    old?.data ? { ...old, data: { ...old.data, ...patch } } : old,
  );
  return snapshot;
}

function restoreChannelCaches(
  queryClient: QueryClient,
  channelId: string,
  snapshot: ChannelCacheSnapshot | undefined,
) {
  if (!snapshot) return;
  queryClient.setQueryData(weldchatKeys.channels(), snapshot.channels);
  queryClient.setQueryData(weldchatKeys.dms(), snapshot.dms);
  queryClient.setQueryData(weldchatKeys.channelDetail(channelId), snapshot.detail);
  restoreRecordChats(queryClient, snapshot.recordChats);
}

/**
 * Mute/unmute the current user's membership.
 *
 * Bug fix, not just a port: the legacy path (`PATCH /chat/channels/:id/members/me`)
 * was never registered on api-worker's members router, so muting has been 404ing.
 * app-api's `PATCH /api/channels/:channelId/me` is the real implementation.
 */
export function useMuteChannel() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async ({ channelId, mute }: { channelId: string; mute: boolean }) => {
      const client = await getClient();
      return client.patch<unknown>(`/channels/${channelId}/me`, { isMuted: mute });
    },
    // The list endpoints return the caller's own `isMuted`; flip the cached rows
    // right away so the sidebar menu and indicator follow the click.
    onMutate: ({ channelId, mute }) => patchChannelInCaches(queryClient, channelId, { isMuted: mute }),
    onError: (_err, variables, snapshot) => restoreChannelCaches(queryClient, variables.channelId, snapshot),
    onSettled: (_data, _err, variables) => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.channels() });
      queryClient.invalidateQueries({ queryKey: weldchatKeys.dms() });
      queryClient.invalidateQueries({ queryKey: weldchatKeys.channelDetail(variables.channelId) });
      // A muted record chat no longer counts as unread in its group header.
      if (isCachedRecordChat(queryClient, variables.channelId)) {
        queryClient.invalidateQueries({ queryKey: weldchatKeys.recordChatSummary() });
      }
    },
  });
}

/** Archive / unarchive a channel (`PATCH /api/channels/:id { isArchived }`). */
function useSetChannelArchived(isArchived: boolean) {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async (channelId: string) => {
      const client = await getClient();
      return client.patch<unknown>(`/channels/${channelId}`, { isArchived });
    },
    onMutate: (channelId) => patchChannelInCaches(queryClient, channelId, { isArchived }),
    onError: (_err, channelId, snapshot) => restoreChannelCaches(queryClient, channelId, snapshot),
    onSettled: (_data, _err, channelId) => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.channels() });
      queryClient.invalidateQueries({ queryKey: weldchatKeys.dms() });
      queryClient.invalidateQueries({ queryKey: weldchatKeys.channelDetail(channelId) });
    },
  });
}

export function useArchiveChannel() {
  return useSetChannelArchived(true);
}

export function useUnarchiveChannel() {
  return useSetChannelArchived(false);
}

// ============================================================================
// Record chats (companies, people, tasks, projects, domains)
// ============================================================================

/**
 * One record chat as `/chat-entity-channels` lists it: the channel row plus the
 * caller's own state on it. Following = having a membership row.
 */
export type RecordChatListItem = ChatChannel &
  RecordChatCallerState & {
    entityType: string;
    entityId: string;
    lastMessagePreview?: string | null;
  };

type RecordChatPage = ListEnvelope<RecordChatListItem>;
type RecordChatListCache = InfiniteData<RecordChatPage, string | undefined>;
type RecordChatSummaryCache = { data: RecordChatTypeSummary[] };
type RecordChatCacheSnapshot = Array<[QueryKey, unknown]>;

/** Rows per request. The sidebar shows a handful per type; the rest is for the record chats page. */
const RECORD_CHAT_PAGE = 25;

export interface RecordChatsOptions {
  filter?: RecordChatFilter;
  /** `unread` puts the caller's unread chats first (the records page). */
  sort?: RecordChatSort;
  search?: string;
  enabled?: boolean;
  /**
   * Keep showing the previous rows while another type, filter or search
   * loads (`isPlaceholderData`), so the records page keeps its toolbar and
   * search box instead of dropping back to a spinner on every keystroke.
   */
  keepPrevious?: boolean;
}

/**
 * Record chats of one type (all types when `type` is undefined), latest
 * activity first unless `sort` says otherwise, paged by cursor. The sidebar
 * groups use `following`.
 */
export function useRecordChats(
  type: RecordChatType | undefined,
  { filter = 'following', sort = 'recent', search = '', enabled = true, keepPrevious = false }: RecordChatsOptions = {},
) {
  const { getClient } = useAppApiClient();
  return useInfiniteQuery({
    queryKey: weldchatKeys.recordChatList(type, filter, search, sort),
    queryFn: async ({ pageParam }) => {
      const client = await getClient();
      const qs = new URLSearchParams({ filter, limit: String(RECORD_CHAT_PAGE) });
      if (sort !== 'recent') qs.set('sort', sort);
      if (type) qs.set('type', type);
      if (search) qs.set('search', search);
      if (pageParam) qs.set('cursor', pageParam);
      return client.get<RecordChatPage>(`/chat-entity-channels?${qs.toString()}`);
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage: RecordChatPage) =>
      lastPage?.pagination?.hasMore ? (lastPage.pagination.cursor ?? undefined) : undefined,
    placeholderData: keepPrevious ? keepPreviousData : undefined,
    enabled,
  });
}

/** Per record type: followed chats, unread chats and unread mentions (the sidebar group headers). */
export function useRecordChatSummary(enabled = true) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: weldchatKeys.recordChatSummary(),
    queryFn: async () => {
      const client = await getClient();
      return client.get<RecordChatSummaryCache>('/chat-entity-channels/summary');
    },
    enabled,
  });
}

/** Every loaded row of every cached record chat list, with the list's filter. */
function cachedRecordChatRows(queryClient: QueryClient): Array<{ filter: unknown; row: RecordChatListItem }> {
  const out: Array<{ filter: unknown; row: RecordChatListItem }> = [];
  for (const [key, data] of queryClient.getQueriesData<RecordChatListCache>({
    queryKey: weldchatKeys.recordChatLists(),
  })) {
    const filter = key[4];
    for (const page of data?.pages ?? []) {
      for (const row of page?.data ?? []) out.push({ filter, row });
    }
  }
  return out;
}

/** True when the channel is a record chat this client has seen (in a list or as the open chat). */
export function isCachedRecordChat(queryClient: QueryClient, channelId: string): boolean {
  const detail = queryClient.getQueryData<{ data: ChatChannel }>(weldchatKeys.channelDetail(channelId));
  if (detail?.data?.type === 'entity') return true;
  return cachedRecordChatRows(queryClient).some(({ row }) => row.id === channelId);
}

/** True when the channel is in neither the channel list nor the DM list. */
function isUnlistedChannel(queryClient: QueryClient, channelId: string): boolean {
  const inList = (key: QueryKey) =>
    !!queryClient.getQueryData<ChannelListCache>(key)?.data?.some((ch) => ch.id === channelId);
  return !inList(weldchatKeys.channels()) && !inList(weldchatKeys.dms());
}

/**
 * Whether a user-topic event about this channel (new message, read, mention)
 * can change the record chat lists: it is a record chat we hold, or a channel
 * we don't list anywhere, which may be a record chat beyond the loaded rows.
 */
export function affectsRecordChats(queryClient: QueryClient, channelId: string | undefined): boolean {
  if (!channelId) return true;
  return isCachedRecordChat(queryClient, channelId) || isUnlistedChannel(queryClient, channelId);
}

function mapRecordChatRows(
  old: RecordChatListCache | undefined,
  fn: (rows: RecordChatListItem[]) => RecordChatListItem[],
): RecordChatListCache | undefined {
  if (!old?.pages) return old;
  return { ...old, pages: old.pages.map((page) => (page?.data ? { ...page, data: fn(page.data) } : page)) };
}

/** Patch one record chat in every cached record chat list. */
function patchRecordChatLists(queryClient: QueryClient, channelId: string, patch: Partial<RecordChatListItem>) {
  queryClient.setQueriesData<RecordChatListCache>({ queryKey: weldchatKeys.recordChatLists() }, (old) =>
    mapRecordChatRows(old, (rows) => rows.map((row) => (row.id === channelId ? { ...row, ...patch } : row))),
  );
}

function snapshotRecordChats(queryClient: QueryClient): RecordChatCacheSnapshot {
  return queryClient.getQueriesData({ queryKey: weldchatKeys.recordChats() });
}

function restoreRecordChats(queryClient: QueryClient, snapshot: RecordChatCacheSnapshot | undefined) {
  for (const [key, data] of snapshot ?? []) queryClient.setQueryData(key, data);
}

function adjustRecordChatSummary(
  queryClient: QueryClient,
  type: RecordChatType,
  delta: Pick<RecordChatTypeSummary, 'followed' | 'unread' | 'mentions'>,
) {
  queryClient.setQueryData<RecordChatSummaryCache>(weldchatKeys.recordChatSummary(), (old) =>
    old?.data
      ? {
          ...old,
          data: old.data.map((s) =>
            s.type === type
              ? {
                  ...s,
                  followed: Math.max(0, s.followed + delta.followed),
                  unread: Math.max(0, s.unread + delta.unread),
                  mentions: Math.max(0, s.mentions + delta.mentions),
                }
              : s,
          ),
        }
      : old,
  );
}

/** Add or drop the caller in the open chat's member list, which says whether they follow it. */
function setFollowingInChannelDetail(
  queryClient: QueryClient,
  channelId: string,
  userId: string,
  following: boolean,
) {
  queryClient.setQueryData<{ data: ChatChannel }>(weldchatKeys.channelDetail(channelId), (old) => {
    if (!old?.data) return old;
    const members = (old.data.members as ChatChannelMember[] | undefined) ?? [];
    const others = members.filter((m) => m.userId !== userId);
    return {
      ...old,
      data: { ...old.data, members: following ? [...others, { id: `pending_${userId}`, userId }] : others },
    };
  });
}

export interface RecordChatFollowVariables {
  entityType: RecordChatType;
  entityId: string;
  /** The chat's channel, when it exists: lets the cached rows flip right away. */
  channelId?: string | null;
}

function recordChatUnread(row: RecordChatListItem): boolean {
  return (
    !row.isMuted &&
    !!row.lastMessageAt &&
    (!row.lastReadAt || new Date(row.lastMessageAt).getTime() > new Date(row.lastReadAt).getTime())
  );
}

function useRecordChatFollowMutation(following: boolean) {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  const { userId } = useAuth();
  return useMutation({
    mutationFn: async ({ entityType, entityId }: RecordChatFollowVariables) => {
      const client = await getClient();
      const path = `/chat-entity-channels/${encodeURIComponent(entityType)}/${encodeURIComponent(entityId)}/follow`;
      if (following) return client.post<unknown>(path);
      return client.delete<unknown>(path);
    },
    onMutate: async ({ entityType, channelId }) => {
      await queryClient.cancelQueries({ queryKey: weldchatKeys.recordChats() });
      const snapshot = {
        recordChats: snapshotRecordChats(queryClient),
        detail: channelId ? queryClient.getQueryData(weldchatKeys.channelDetail(channelId)) : undefined,
      };
      if (!channelId) return snapshot;
      if (userId) setFollowingInChannelDetail(queryClient, channelId, userId, following);

      const known = cachedRecordChatRows(queryClient).find(({ row }) => row.id === channelId)?.row;
      if (following) {
        patchRecordChatLists(queryClient, channelId, { isFollowing: true });
        if (known && !known.isFollowing) adjustRecordChatSummary(queryClient, entityType, { followed: 1, unread: 0, mentions: 0 });
        return snapshot;
      }
      // Unfollowing drops the chat from the followed lists (the sidebar) and
      // keeps it, unfollowed, in the "all I can see" lists.
      for (const [key] of queryClient.getQueriesData<RecordChatListCache>({ queryKey: weldchatKeys.recordChatLists() })) {
        queryClient.setQueryData<RecordChatListCache>(key, (old) =>
          mapRecordChatRows(old, (rows) =>
            key[4] === 'all'
              ? rows.map((row) => (row.id === channelId ? { ...row, isFollowing: false } : row))
              : rows.filter((row) => row.id !== channelId),
          ),
        );
      }
      if (known?.isFollowing) {
        adjustRecordChatSummary(queryClient, entityType, {
          followed: -1,
          unread: recordChatUnread(known) ? -1 : 0,
          mentions: -(known.unreadMentionCount ?? 0),
        });
      }
      return snapshot;
    },
    onError: (_err, { channelId }, snapshot) => {
      restoreRecordChats(queryClient, snapshot?.recordChats);
      if (channelId) queryClient.setQueryData(weldchatKeys.channelDetail(channelId), snapshot?.detail);
    },
    onSettled: (_data, _err, { channelId }) => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.recordChats() });
      if (channelId) {
        queryClient.invalidateQueries({ queryKey: weldchatKeys.channelDetail(channelId) });
        queryClient.invalidateQueries({ queryKey: weldchatKeys.members(channelId) });
      }
    },
  });
}

/** Follow a record chat (`POST …/:type/:id/follow`); creates the chat when the record has none yet. */
export function useFollowRecordChat() {
  return useRecordChatFollowMutation(true);
}

/** Unfollow a record chat: it leaves the sidebar but stays readable on the record. */
export function useUnfollowRecordChat() {
  return useRecordChatFollowMutation(false);
}

export interface RecordChatArchiveInput {
  entityType: string;
  entityId: string;
  channelId: string;
  isArchived: boolean;
}

/**
 * Archive or unarchive a record's chat for the current user
 * (`PATCH /api/chat-entity-channels/:entityType/:entityId/archive`). Unlike
 * `PATCH /channels/:id { isArchived }`, it changes nothing for the others who
 * follow the chat, and everyone can still post in it.
 */
export function useSetRecordChatArchived() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async ({ entityType, entityId, isArchived }: RecordChatArchiveInput) => {
      const client = await getClient();
      return client.patch<unknown>(
        `/chat-entity-channels/${encodeURIComponent(entityType)}/${encodeURIComponent(entityId)}/archive`,
        { isArchived },
      );
    },
    onMutate: ({ channelId, isArchived }) =>
      patchChannelInCaches(queryClient, channelId, { isArchivedForMe: isArchived }),
    onError: (_err, { channelId }, snapshot) => restoreChannelCaches(queryClient, channelId, snapshot),
    onSettled: (_data, _err, { channelId }) => {
      void queryClient.invalidateQueries({ queryKey: weldchatKeys.recordChats() });
      void queryClient.invalidateQueries({ queryKey: weldchatKeys.channelDetail(channelId) });
    },
  });
}

// ============================================================================
// DM Queries
// ============================================================================

export function useDmChannels(enabled = true) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: weldchatKeys.dms(),
    queryFn: async () => {
      const client = await getClient();
      return client.get<ListEnvelope<ChatDm>>('/chat-dm');
    },
    enabled,
    staleTime: SHELL_QUERY_STALE_TIME_MS,
  });
}

export function useCreateDm() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async (data: CreateDmRequest) => {
      const client = await getClient();
      return client.post<{ data: ChatDm }>('/chat-dm', data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.dms() });
    },
  });
}

/**
 * Resolve a target userId to a 1:1 DM channel (creates if needed).
 */
export function useDmByUser(targetUserId: string, { fresh }: FreshCheckOptions = {}) {
  const { getClient } = useAppApiClient();
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: weldchatKeys.dmByUser(targetUserId),
    queryFn: async () => {
      const client = await getClient();
      return client.get<{ data: ChatDm }>(`/chat-dm/${targetUserId}`);
    },
    // Edition flags (4.F3): team member panels (core) open a DM too.
    enabled: !!targetUserId && isModuleOffered('chat'),
    // Someone who hasn't accepted their invitation stays that way for a while:
    // answer at once rather than after three retries. So does nobody by that id.
    retry: (failureCount, error) =>
      !isInvitationPendingError(error) && !isChannelGoneError(error) && failureCount < 3,
    ...freshCheck(fresh),
  });

  // When the DM channel is resolved (possibly newly created), refresh the sidebar list
  const channelId = query.data?.data?.id;
  useEffect(() => {
    if (channelId) {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.dms() });
    }
  }, [channelId, queryClient]);

  return query;
}

// ============================================================================
// Bookmark Queries
// ============================================================================

/**
 * The current user's bookmarks, newest first.
 *
 * `GET /api/chat-bookmarks` now left-joins the message and channel, so the
 * `messageContent` / `messageAuthorName` / `channelName` / … fields the
 * bookmarks page, panel and popover render come back hydrated.
 *
 * Delta: app-api paginates where the legacy route returned every bookmark.
 * Pinned to app-api's 100-row ceiling — a user with more than 100 bookmarks
 * sees their most recent 100.
 */
export function useBookmarks() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: weldchatKeys.bookmarks(),
    queryFn: async () => {
      const client = await getClient();
      return client.get<ListEnvelope<ChatBookmark>>(`/chat-bookmarks?limit=${MAX_PAGE}`);
    },
  });
}

export function useBookmarkMessage() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async (data: { messageId: string; channelId: string; note?: string }) => {
      const client = await getClient();
      return client.post<{ data: ChatBookmark }>('/chat-bookmarks', data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.bookmarks() });
    },
  });
}

export function useDeleteBookmark() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async (bookmarkId: string) => {
      const client = await getClient();
      return client.delete<unknown>(`/chat-bookmarks/${bookmarkId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.bookmarks() });
    },
  });
}

// ============================================================================
// Section Queries
// ============================================================================

/**
 * Chat sections, position-ordered.
 *
 * app-api's list orders by `createdAt DESC` and paginates; the sidebar needs
 * them in `position` order, so we pull a full page and sort here to keep the
 * legacy `{ data: sections }` contract. Behaviour delta worth knowing: the
 * legacy route auto-seeded a default "Channels" section on first read — app-api
 * does not, so a brand-new workspace now starts with zero sections.
 */
export function useSections(enabled = true) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: weldchatKeys.sections(),
    queryFn: async () => {
      const client = await getClient();
      const res = await client.get<ListEnvelope<ChatSection>>(`/chat-sections?limit=${MAX_PAGE}`);
      const sections = [...(res.data ?? [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
      return { data: sections };
    },
    enabled,
  });
}

export function useCreateSection() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async (data: { name: string; position?: number }) => {
      const client = await getClient();
      // The legacy route defaulted `position` to "end of list" server-side;
      // app-api's create is a plain insert, so resolve it here. Read from the
      // server rather than the query cache — onMutate has already written an
      // optimistic row into that cache by the time this runs.
      let position = data.position;
      if (position === undefined) {
        const current = await client.get<ListEnvelope<ChatSection>>(`/chat-sections?limit=${MAX_PAGE}`);
        const positions = (current.data ?? []).map((s) => s.position ?? 0);
        position = positions.length > 0 ? Math.max(...positions) + 1 : 0;
      }
      return client.post<{ data: ChatSection }>('/chat-sections', { ...data, position });
    },
    onMutate: async (data) => {
      await queryClient.cancelQueries({ queryKey: weldchatKeys.sections() });
      const previous = queryClient.getQueryData<{ data: ChatSection[] }>(weldchatKeys.sections());
      const existing = previous?.data ?? [];
      const nextPosition =
        data.position ??
        (existing.length > 0
          ? Math.max(...existing.map((s) => s.position ?? 0)) + 1
          : 0);
      const optimisticId = `optimistic_csec_${Date.now()}`;
      const now = new Date().toISOString();
      const optimistic = {
        id: optimisticId,
        name: data.name,
        position: nextPosition,
        createdAt: now,
        updatedAt: now,
      };
      queryClient.setQueryData(weldchatKeys.sections(), {
        ...(previous ?? { success: true }),
        data: [...existing, optimistic],
      });
      return { previous, optimisticId };
    },
    onError: (_err, _data, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(weldchatKeys.sections(), context.previous);
      }
      toast.error(getTranslations('platformShell').mutationErrors.chatSectionCreate);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.sections() });
    },
  });
}

export function useUpdateSection() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async ({ sectionId, ...data }: { sectionId: string; name?: string; position?: number }) => {
      const client = await getClient();
      return client.patch<unknown>(`/chat-sections/${sectionId}`, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.sections() });
    },
  });
}

/**
 * Delete a section.
 *
 * `chatChannels.sectionId` carries a foreign key to `chatSections.id` with no
 * ON DELETE rule, so deleting a section that still has channels in it raises an
 * FK violation. The legacy handler nulled the assigned channels out server-side
 * first; app-api's `DELETE /api/chat-sections/:id` is a plain delete, so the
 * unassign step is done here — the same client-side composition
 * useAssignChannelToSection already relies on (`PATCH /channels/:id`).
 *
 * Non-atomic: if the delete fails after the unassign, the channels are left
 * section-less rather than wrongly parented. That is the safe direction, and
 * the legacy loop was equally non-atomic. Owning this properly means a cascade
 * (or ON DELETE SET NULL) on the app-api section delete — flagged in the W5b
 * report as the follow-up for whoever owns routes/chat-sections.
 */
export function useDeleteSection() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async (sectionId: string) => {
      const client = await getClient();
      // Server nulls out channel.sectionId before deleting the section.
      return client.delete<unknown>(`/chat-sections/${sectionId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.sections() });
      queryClient.invalidateQueries({ queryKey: weldchatKeys.channels() });
    },
  });
}

/**
 * Section assignment is a column on the channel, not a join table — the legacy
 * `PUT /chat/sections/:sectionId/channels/:channelId` did nothing but
 * `UPDATE chat_channels SET section_id = ?`. Expressed directly against
 * app-api's channel PATCH. The `sectionId` param is kept in the signature so
 * callers and the invalidation set are unchanged.
 */
export function useAssignChannelToSection() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async ({ sectionId, channelId }: { sectionId: string; channelId: string }) => {
      const client = await getClient();
      return client.patch<unknown>(`/channels/${channelId}`, { sectionId });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.sections() });
      queryClient.invalidateQueries({ queryKey: weldchatKeys.channels() });
    },
  });
}

/** Mirror of useAssignChannelToSection — clears the channel's `sectionId`. */
export function useRemoveChannelFromSection() {
  const queryClient = useQueryClient();
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async ({ channelId }: { sectionId: string; channelId: string }) => {
      const client = await getClient();
      return client.patch<unknown>(`/channels/${channelId}`, { sectionId: null });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: weldchatKeys.sections() });
      queryClient.invalidateQueries({ queryKey: weldchatKeys.channels() });
    },
  });
}

// ============================================================================
// Clip Mutations
// ============================================================================

/**
 * Asks for a clip's transcript (`POST /api/chat-clips/:channelId`). The server
 * marks the clip as processing and starts a background job; the finished (or
 * failed) transcript arrives through `clip:transcript:updated`. The clip shows
 * as processing as soon as it is asked for, before the request goes out: a run
 * that fails at once can announce its result before this request's response
 * arrives, and nothing may put it back to processing after that. A refusal (no
 * credits, already running, …) restores the clip's transcript and is shown
 * with the server's message.
 */
export function useTranscribeClip() {
  const { getClient } = useAppApiClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ channelId, messageId, attachmentId }: { channelId: string; messageId: string; attachmentId: string }) => {
      const client = await getClient();
      return client.post<unknown>(`/chat-clips/${channelId}`, { messageId, attachmentId });
    },
    onMutate: ({ channelId, messageId, attachmentId }) => {
      const previous = clipTranscriptInCache(queryClient, channelId, messageId, attachmentId);
      updateClipTranscriptInCache(queryClient, channelId, messageId, attachmentId, { status: 'processing' });
      return { previous };
    },
    onError: (error, { channelId, messageId, attachmentId }, context) => {
      if (context) updateClipTranscriptInCache(queryClient, channelId, messageId, attachmentId, context.previous);
      toast.error(isApiError(error) ? error.message : getTranslations('weldchat').clipPlayer.transcriptFailed);
    },
  });
}

/** A clip attachment's transcript as the message or thread cache holds it. */
function clipTranscriptInCache(
  queryClient: QueryClient,
  channelId: string,
  messageId: string,
  attachmentId: string,
): Record<string, unknown> | undefined {
  const pages = queryClient.getQueryData<MessagesCache>(weldchatKeys.messages(channelId))?.pages ?? [];
  const threads = queryClient.getQueriesData<ThreadCache>({ queryKey: [...weldchatKeys.all, 'thread', channelId] });
  const messages = [
    ...pages.flatMap((page) => page.data?.messages ?? []),
    ...threads.flatMap(([, thread]) => thread?.data ?? []),
  ];
  return messages.find((m) => m.id === messageId)?.attachments?.find((att) => att.id === attachmentId)?.transcript;
}

/**
 * Update a clip attachment's transcript in the message cache, and in the
 * channel's open threads (a clip can be a thread reply). `undefined` clears
 * it. Called when a real-time CLIP_TRANSCRIPT_UPDATED event is received.
 */
export function updateClipTranscriptInCache(
  queryClient: QueryClient,
  channelId: string,
  messageId: string,
  attachmentId: string,
  transcript: Record<string, unknown> | undefined,
) {
  const withTranscript = (m: ChatMessage): ChatMessage => {
    if (m.id !== messageId) return m;
    return {
      ...m,
      attachments: m.attachments?.map((att) =>
        att.id === attachmentId ? { ...att, transcript } : att,
      ),
    };
  };
  queryClient.setQueryData<MessagesCache>(weldchatKeys.messages(channelId), (old) => {
    if (!old?.pages) return old;
    return {
      ...old,
      pages: old.pages.map((p) => ({
        ...p,
        data: {
          ...p.data,
          messages: p.data?.messages?.map(withTranscript),
        },
      })),
    };
  });
  queryClient.setQueriesData<ThreadCache>({ queryKey: [...weldchatKeys.all, 'thread', channelId] }, (old) =>
    old?.data ? { ...old, data: old.data.map(withTranscript) } : old,
  );
}

// ============================================================================
// Workspace Members (for DM user picker)
// ============================================================================

/** Raw `workspaceMembers` row as app-api's `/team-members` projects it. */
interface TeamMemberRow {
  id: string;
  userId: string;
  name: string | null;
  email?: string | null;
  picture: string | null;
  role: string | null;
  status: string | null;
  memberType?: string | null;
  permissions?: unknown;
  roleId?: string | null;
  createdAt?: string;
}

/**
 * Every workspace member, for the DM picker / channel invite / @mention
 * autocomplete.
 *
 * `?memberType=all` is required: app-api defaults the team directory to
 * INTERNAL only, whereas the legacy `/settings/members` returned guests too and
 * the chat pickers depend on that. `limit` is pushed to app-api's 100 ceiling —
 * legacy silently defaulted to a page size of 20, which quietly truncated the
 * mention list in any workspace with more than 20 people.
 *
 * The response is re-shaped into the legacy transform (`auth0Id`,
 * uppercase `role`/`workspaceRole`, `name` fallback) so all ~20 consumers —
 * including `fromTeamMember()` — keep working untouched. The rows stay `any`
 * on the way out, exactly as the legacy `client.get<any>` contract did:
 * consumers reach for fields across several different shapes (`firstName`,
 * `workspaceRoleId`, `hoursPerWeek`) and typing the array here would break them
 * at compile time without making any of them more correct.
 *
 * Field delta to be aware of: app-api projects member rows by visibility and
 * `hoursPerWeek` is in none of its field sets, so it no longer comes back here
 * (it fed `fromTeamMember` → the chat profile panel). `email` is only included
 * for callers holding `team:read`; everyone else now gets the public projection
 * instead of the blanket 403 the legacy route returned.
 */
export function useWorkspaceMembers() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: weldchatKeys.workspaceMembers(),
    queryFn: async () => {
      const client = await getClient();
      const res = await client.get<ListEnvelope<TeamMemberRow>>(
        `/team-members?memberType=all&limit=${MAX_PAGE}`,
      );
      // See the "rows stay `any`" rationale in the docblock above: ~20 consumers
      // reach for fields (firstName, workspaceRoleId, hoursPerWeek, …) this
      // transform doesn't produce, and typing the array would break them at
      // compile time without making any of them more correct.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data: any[] = (res.data ?? []).map((m) => {
        const role = (m.role ?? 'member').toUpperCase();
        return {
          id: m.id,
          auth0Id: m.userId,
          email: m.email ?? '',
          name: m.name || m.email || 'Unknown',
          picture: m.picture,
          role,
          workspaceRole: role,
          status: m.status || 'ACTIVE',
          userId: m.userId,
          memberType: m.memberType,
          permissions: m.permissions ?? [],
          roleId: m.roleId,
          createdAt: m.createdAt,
        };
      });
      return { ...res, data };
    },
  });
}
