import { useCallback, useEffect, useLayoutEffect, useRef, useMemo, useState } from 'react';
import { useAuth } from '@/lib/auth';
import { getTranslations } from '@/lib/i18n';
import {
  useMessages,
  useThreadMessages,
  useChatMessage,
  useWorkspaceMembers,
  useChannelMembers,
  useBookmarks,
  useChannel,
  useReadReceipts,
  weldchatKeys,
} from '@/hooks/queries/use-weldchat-queries';
import { ChannelEmptyState } from './channel-empty-state';
import { withOtherMembers } from '../lib/other-members';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { useQuery } from '@tanstack/react-query';
import { MessageItem, type CommentRecord, type MessageItemMessage } from './message-item';
import { MessageSkeleton } from './message-skeleton';
import { Button } from '@weldsuite/ui/components/button';
import { ChevronDown, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { RoomClient } from '@weldsuite/realtime/client';
import { useChatContext } from './chat-context';
import { isSystemNotice } from '../lib/system-notice';
import { cn } from '@/lib/utils';
import { buildCallHistory } from '../lib/call-history';
import { isFeatureAvailable } from '@/lib/edition';
import { flashMessageWhenMounted } from '../lib/jump-to-message';
import { firstUnreadMessageId, type UnreadMarker } from '../lib/unread-divider';
import type { ChatMessage } from '@/hooks/queries/use-weldchat-queries';
import type { ChatCall } from '@weldsuite/db/schema/chat-calls';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { getLocale } from '@weldsuite/i18n';

/** A message row as this list's cache-merge + filter pipeline builds it. */
interface ListMessage extends ChatMessage {
  isBookmarked: boolean;
}

/** Normalizes `useMessages()` (infinite, channel view) and `useThreadMessages()`
 * (flat, thread view) — only one is ever actually enabled at a time — onto a
 * single shape. `fetchNextPage`/`hasNextPage`/`isFetchingNextPage` only exist
 * on the infinite-query result; they're simply absent (falsy) in thread mode. */
interface MessagesQueryResult {
  data?: {
    pages?: Array<{ data?: { messages?: ChatMessage[] } | ChatMessage[] }>;
    data?: ChatMessage[];
  };
  isLoading: boolean;
  isError?: boolean;
  refetch?: () => void;
  fetchNextPage?: () => void;
  hasNextPage?: boolean;
  isFetchingNextPage?: boolean;
}

/** Quote of a Discord-style inline reply, stored at `metadata.replyTo`. */
function inlineReplyOf(message: ChatMessage) {
  const metadata = message.metadata as { replyTo?: { authorId?: string; authorName?: string; authorAvatar?: string | null; content?: string } } | null | undefined;
  return metadata?.replyTo ?? undefined;
}

interface ReadReceiptEntry {
  userId: string;
  userName?: string;
  userAvatar?: string;
}

/** Most older pages a message deep link will load while looking for its target. */
const MAX_JUMP_PAGES = 10;
/** How long after a jump the list ignores scroll events for its pin-to-bottom decision. */
const JUMP_SETTLE_MS = 1500;
/** Sending a message scrolls back to the bottom from at most this many screens up. */
const SEND_FOLLOW_SCREENS = 2;

interface MessageListProps {
  channelId: string;
  parentId?: string;
  showChannel?: boolean;
  client?: RoomClient | null;
  /** Deep-link target (`?msg=`): scrolled to and highlighted once found; channel view only. */
  targetMessageId?: string;
  /** Called once the deep link has been handled (jumped to, or reported as not found): clear it from the URL. */
  onTargetHandled?: () => void;
  /** Where this visit's "New messages" line goes (from opening the channel); channel view only. */
  unreadMarker?: UnreadMarker | null;
  /** A one-on-one chat: the other person's bubbles have no avatar and no name, as in the mobile apps. */
  oneOnOne?: boolean;
}

export function MessageList({
  channelId,
  parentId,
  showChannel,
  targetMessageId,
  onTargetHandled,
  unreadMarker,
  oneOnOne = false,
}: Readonly<MessageListProps>) {
  const t = getTranslations('weldchat');
  const { userId: currentUserId } = useAuth();
  const { getClient } = useAppApiClient();
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // Check if there's an active call on this channel
  const { data: activeCallData } = useQuery({
    queryKey: weldchatKeys.activeCall(channelId),
    queryFn: async () => {
      const c = await getClient();
      return c.get<{ data: ChatCall | null }>(`/chat-calls/active/${channelId}`);
    },
    refetchInterval: 10000,
    enabled: !parentId && isFeatureAvailable('chat-calls'),
  });
  const hasActiveCall = !!activeCallData?.data;
  // Always call both hooks to satisfy rules of hooks — only one will be enabled
  const messagesResult = useMessages(parentId ? '' : channelId);
  const threadResult = useThreadMessages(channelId, parentId || '');

  const { data, isLoading, isError, refetch, fetchNextPage, hasNextPage, isFetchingNextPage } =
    (parentId ? threadResult : messagesResult) as MessagesQueryResult;

  // Channel info — used by the empty state, and by comment threads for the
  // title of the board, sheet or document the chat belongs to (in a thread
  // too). Hits the same cache the page already populated, so no extra fetch in
  // normal navigation.
  const { data: channelData } = useChannel(channelId);
  const channel = channelData?.data;
  const record = useMemo<CommentRecord | undefined>(
    () =>
      channel?.entityType
        ? {
            type: channel.entityType,
            id: channel.entityId ?? undefined,
            title: channel.entityDisplayName || channel.name || '',
          }
        : undefined,
    [channel?.entityType, channel?.entityId, channel?.entityDisplayName, channel?.name],
  );

  // Workspace members + agent members for resolving @mention badges
  const { data: membersData } = useWorkspaceMembers();
  const { data: channelMembersData } = useChannelMembers(channelId);
  const membersMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of membersData?.data ?? []) {
      if (m.userId && m.name) map.set(m.userId, m.name);
    }
    // Agents that were added to this channel — lets <@agt_*> render as "@AgentName"
    for (const m of channelMembersData?.data ?? []) {
      if (m.memberType === 'agent' && m.userId && m.name) map.set(m.userId, m.name);
    }
    return map;
  }, [membersData, channelMembersData]);

  // Bookmarked message IDs for visual indicator
  const { data: bookmarksData } = useBookmarks();
  const bookmarkedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const bk of bookmarksData?.data ?? []) ids.add(bk.messageId);
    return ids;
  }, [bookmarksData]);

  // Per-message read receipts
  const { data: readReceiptsData } = useReadReceipts(channelId);
  const readByMap = useMemo(() => {
    const map = new Map<string, Array<{ userId: string; userName: string; userAvatar?: string }>>();
    const grouped = readReceiptsData?.data;
    if (!grouped) return map;
    for (const [messageId, readers] of Object.entries(grouped)) {
      const filtered = (readers as ReadReceiptEntry[]).filter(
        (r) => r.userId !== currentUserId
      );
      if (filtered.length > 0) {
        map.set(
          messageId,
          filtered.map((r) => ({
            userId: r.userId,
            userName: r.userName || '',
            userAvatar: r.userAvatar || undefined,
          })),
        );
      }
    }
    return map;
  }, [readReceiptsData, currentUserId]);

  const { filters, openThread } = useChatContext();

  // Channel pages arrive newest-first; reverse them to chronological (oldest
  // first, newest at bottom). Thread replies are already sorted oldest-first by
  // `useThreadMessages`, so they must not be reversed again.
  const allMessages = useMemo((): ListMessage[] => {
    const paged = data?.pages?.flatMap((page) => {
      const d = page.data;
      return Array.isArray(d) ? d : (d?.messages ?? []);
    });
    const chronological = paged ? [...paged].reverse() : [...(data?.data ?? [])];
    return chronological.map((m) => ({
      ...m,
      isBookmarked: bookmarkedIds.has(m.id),
    }));
  }, [data, bookmarkedIds]);

  // Thread view: the message the thread hangs off, shown above the replies.
  const { data: threadParentData } = useChatMessage(parentId ?? '');
  const threadParent = parentId ? (threadParentData?.data as MessageItemMessage | undefined) : undefined;

  // Apply client-side filters
  const filteredMessages = useMemo(() => {
    let filtered = allMessages;

    // Type filter
    if (filters.type === 'messages') {
      filtered = filtered.filter((m) => !m.attachments?.length && m.content?.trim());
    } else if (filters.type === 'files') {
      filtered = filtered.filter((m) => m.attachments?.some((a) => !a.mimeType?.startsWith('image/')));
    } else if (filters.type === 'images') {
      filtered = filtered.filter((m) => m.attachments?.some((a) => a.mimeType?.startsWith('image/')));
    } else if (filters.type === 'links') {
      filtered = filtered.filter((m) => m.content && /https?:\/\/[^\s]+/.test(m.content));
    }

    // Keyword search
    if (filters.search) {
      const q = filters.search.toLowerCase();
      filtered = filtered.filter((m) => m.content?.toLowerCase().includes(q));
    }

    // From filter
    if (filters.from.length > 0) {
      const names = new Set(filters.from.map((n) => n.toLowerCase()));
      filtered = filtered.filter((m) => {
        const name = m.authorName?.toLowerCase();
        return name ? names.has(name) : false;
      });
    }

    // Date filter
    if (filters.date) {
      const filterDateStr = filters.date.toDateString();
      filtered = filtered.filter((m) => new Date(m.createdAt ?? '').toDateString() === filterDateStr);
    }

    return filtered;
  }, [allMessages, filters]);

  // One row per call: the "ended" notice folds into its "started" notice. Paired
  // over the unfiltered list so a search can't split a call apart.
  const callHistory = useMemo(() => buildCallHistory(allMessages), [allMessages]);
  const messages = useMemo(() => {
    const shown = new Set(filteredMessages.map((m) => m.id));
    const byId = new Map(allMessages.map((m) => [m.id, m]));
    const rows: ListMessage[] = [];
    for (const m of filteredMessages) {
      const startId = callHistory.folded.get(m.id);
      const start = startId ? byId.get(startId) : undefined;
      if (!startId) rows.push(m);
      // The filters matched a call's end but not its start: show the call's row here.
      else if (start && !shown.has(startId)) {
        shown.add(startId);
        rows.push(start);
      }
    }
    return rows;
  }, [allMessages, filteredMessages, callHistory]);

  // The last call that hasn't ended: only that one shows as live
  const lastCallStartedId = useMemo(() => {
    if (!hasActiveCall) return null;
    for (let i = allMessages.length - 1; i >= 0; i--) {
      const call = callHistory.calls.get(allMessages[i].id);
      if (call && !call.outcome && !call.endOnly) return allMessages[i].id;
    }
    return null;
  }, [allMessages, callHistory, hasActiveCall]);

  // The first message that was unread when the channel opened gets the "New messages" line.
  const firstUnreadId = useMemo(
    () => (parentId ? null : firstUnreadMessageId(messages, unreadMarker, currentUserId)),
    [parentId, messages, unreadMarker, currentUserId],
  );

  // --- Auto-scroll logic ---
  // Defaults to false = "pin to bottom". Only set to true when user scrolls up.
  const userScrolledUpRef = useRef(false);
  // While a deep-link jump is settling (smooth scroll, pages loading above), scroll
  // events must not flip the list back to "pin to bottom".
  const jumpHoldUntilRef = useRef(0);
  // The newest message at the last commit, to tell a message being added from a reload.
  const lastMessageIdRef = useRef<string | null>(null);
  const holdPosition = useCallback(() => {
    userScrolledUpRef.current = true;
    jumpHoldUntilRef.current = Date.now() + JUMP_SETTLE_MS;
  }, []);

  // Scrolled away from the newest messages: the "jump to latest" button shows.
  const [awayFromBottom, setAwayFromBottom] = useState(false);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const away = el.scrollHeight - el.scrollTop - el.clientHeight > 150;
    setAwayFromBottom(away);
    if (Date.now() < jumpHoldUntilRef.current) return;
    userScrolledUpRef.current = away;
  };

  const jumpToLatest = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    userScrolledUpRef.current = false;
    jumpHoldUntilRef.current = 0;
    setAwayFromBottom(false);
    // The button is gone after this: keep keyboard focus in the list.
    el.focus({ preventScroll: true });
    el.scrollTop = el.scrollHeight;
  };

  // Scroll to bottom synchronously after every DOM commit that changes messages.
  // useLayoutEffect runs before paint, so the user never sees an un-scrolled frame.
  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    const last = messages.at(-1);
    const previousLastId = lastMessageIdRef.current;
    lastMessageIdRef.current = last?.id ?? null;
    if (userScrolledUpRef.current) {
      // Your own message just landed below the view: follow it when you were
      // only a little way up, stay put when you were reading far back. The
      // previous last message must still be there, or this is the sent message
      // taking its server id rather than a new one.
      const sentByMe =
        !!el &&
        !!last &&
        !!previousLastId &&
        last.id !== previousLastId &&
        last.authorId === currentUserId &&
        messages.some((m) => m.id === previousLastId);
      if (!sentByMe) return;
      const fromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (fromBottom > el.clientHeight * SEND_FOLLOW_SCREENS) return;
      userScrolledUpRef.current = false;
      jumpHoldUntilRef.current = 0;
    }
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, currentUserId]);

  // Catch async height changes (images loading, embeds, live call timer, etc.)
  // Depends on isLoading so it re-attaches when the scroll container first mounts.
  useEffect(() => {
    const el = scrollContainerRef.current;
    const inner = el?.firstElementChild;
    if (!el || !inner) return;
    const obs = new ResizeObserver(() => {
      if (!userScrolledUpRef.current) {
        el.scrollTop = el.scrollHeight;
      }
    });
    obs.observe(inner);
    return () => obs.disconnect();
  }, [isLoading]);

  // --- Message deep link (`?msg=<id>`) ---
  // Resolve the target first: a thread reply isn't in the channel list, so its
  // thread's parent message is the anchor and the thread opens beside it.
  const notFoundText = t.messageList.messageNotFound;
  const jumpEnabled = !parentId && !!targetMessageId;
  const { data: jumpTargetData, isError: jumpTargetFailed } = useChatMessage(jumpEnabled && targetMessageId ? targetMessageId : '');
  const jumpTarget = jumpTargetData?.data;
  const jumpDoneRef = useRef<string | null>(null);
  const jumpPagesRef = useRef(0);
  const cancelFlashRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    jumpPagesRef.current = 0;
    // No link in the URL (any more): the next one jumps again, even to the same message.
    if (!targetMessageId) jumpDoneRef.current = null;
  }, [targetMessageId]);

  // The list isn't remounted when the channel/thread changes: drop what belonged to the last one.
  useEffect(() => {
    userScrolledUpRef.current = false;
    setAwayFromBottom(false);
    jumpHoldUntilRef.current = 0;
    jumpDoneRef.current = null;
    jumpPagesRef.current = 0;
  }, [channelId, parentId]);

  useEffect(() => () => cancelFlashRef.current?.(), []);

  useEffect(() => {
    if (!jumpEnabled || !targetMessageId || isLoading || isError) return;
    if (jumpDoneRef.current === targetMessageId) return;
    if (!jumpTarget && !jumpTargetFailed) return;

    const replyParentId = typeof jumpTarget?.parentId === 'string' ? jumpTarget.parentId : undefined;
    const anchorId = replyParentId ?? targetMessageId;
    const otherChannel = !!jumpTarget?.channelId && jumpTarget.channelId !== channelId;

    if (!otherChannel && allMessages.some((m) => m.id === anchorId)) {
      jumpDoneRef.current = targetMessageId;
      // Don't let the pin-to-bottom logic pull the view back down.
      holdPosition();
      const cancels = [flashMessageWhenMounted(anchorId)];
      if (replyParentId) {
        openThread(replyParentId);
        cancels.push(flashMessageWhenMounted(targetMessageId));
      }
      cancelFlashRef.current?.();
      cancelFlashRef.current = () => cancels.forEach((cancel) => cancel());
      onTargetHandled?.();
      return;
    }

    if (isFetchingNextPage) return;
    if (!otherChannel && !jumpTargetFailed && hasNextPage && jumpPagesRef.current < MAX_JUMP_PAGES) {
      jumpPagesRef.current += 1;
      holdPosition();
      fetchNextPage?.();
      return;
    }

    jumpDoneRef.current = targetMessageId;
    toast.info(notFoundText);
    onTargetHandled?.();
  }, [jumpEnabled, targetMessageId, isLoading, isError, jumpTarget, jumpTargetFailed, channelId, allMessages, isFetchingNextPage, hasNextPage, fetchNextPage, openThread, notFoundText, onTargetHandled, holdPosition]);

  // --- "New messages" line ---
  // The list opens at the bottom. When the line sits above the view, start
  // there instead (once per visit), unless a message link is being followed.
  const unreadScrolledRef = useRef(false);
  useEffect(() => {
    if (!firstUnreadId || unreadScrolledRef.current || targetMessageId) return;
    const container = scrollContainerRef.current;
    const line = container?.querySelector<HTMLElement>('[data-chat-divider="unread"]');
    if (!container || !line) return;
    unreadScrolledRef.current = true;
    const offset = line.getBoundingClientRect().top - container.getBoundingClientRect().top;
    if (offset >= 0) return;
    holdPosition();
    container.scrollTop += offset - 8;
  }, [firstUnreadId, targetMessageId, holdPosition]);

  const startsNewDay = (message: ChatMessage, prevMessage: ChatMessage | undefined) =>
    !prevMessage ||
    new Date(message.createdAt ?? '').toDateString() !== new Date(prevMessage.createdAt ?? '').toDateString();

  const replyTargetOf = (message: ChatMessage) =>
    inlineReplyOf(message) ?? (message.parentId ? messages.find((m) => m.id === message.parentId) : undefined);

  /**
   * The message at `index` continues its author's run, as in the WeldChat
   * mobile apps (`MessageLayout.isCompact`): same author, same day, after the
   * one before. It has no name line, and only the run's last message has the
   * avatar. A reply, the first unread message and anything after a notice
   * (a call, a pin, a centred chip) start a run of their own; a notice is
   * never part of one.
   */
  const continuesGroup = (index: number): boolean => {
    const message = messages[index];
    const prevMessage = messages[index - 1];
    if (!message || !prevMessage) return false;
    const timeDiff = new Date(message.createdAt ?? '').getTime() - new Date(prevMessage.createdAt ?? '').getTime();
    return (
      !replyTargetOf(message) &&
      message.id !== firstUnreadId &&
      prevMessage.authorId === message.authorId &&
      !isSystemNotice(prevMessage) &&
      !isSystemNotice(message) &&
      !startsNewDay(message, prevMessage) &&
      !Number.isNaN(timeDiff) &&
      timeDiff >= 0
    );
  };

  if (isLoading)
    return (
      <div className="flex-1 p-4">
        <MessageSkeleton count={8} />
      </div>
    );

  if (isError) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-muted-foreground">{t.messageList.loadError}</p>
        <Button variant="outline" size="sm" onClick={() => refetch?.()}>
          {t.messageList.tryAgain}
        </Button>
      </div>
    );
  }

  return (
    <>
    <style>{`
      @keyframes pinned-flash {
        0% { background-color: transparent; }
        10% { background-color: rgba(59, 130, 246, 0.12); }
        50% { background-color: rgba(59, 130, 246, 0.12); }
        100% { background-color: transparent; }
      }
      .pinned-highlight {
        animation: pinned-flash 1s ease-out forwards;
      }
    `}</style>
    <div ref={scrollContainerRef} tabIndex={-1} onScroll={handleScroll} className="flex-1 overflow-y-auto outline-none scrollbar-thin scrollbar-thumb-transparent hover:scrollbar-thumb-muted-foreground/20" style={{ scrollbarWidth: 'thin', scrollbarColor: 'transparent transparent' }} onMouseEnter={(e) => { e.currentTarget.style.scrollbarColor = 'rgba(150,150,150,0.2) transparent'; }} onMouseLeave={(e) => { e.currentTarget.style.scrollbarColor = 'transparent transparent'; }}>
      {/* A thread starts with its first message right under the panel's header. */}
      {/* data-chat-image-scope: the image lightbox pages through this list's images. */}
      <div data-testid="chat-message-list" data-chat-image-scope className={cn('flex flex-col min-h-full pb-8', parentId ? 'pt-0' : 'pt-4')}>
        {/* Spacer pushes messages to bottom when content is shorter than viewport */}
        <div className="flex-1" />
        {hasNextPage && (
          <div className="flex justify-center py-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => fetchNextPage?.()}
              disabled={isFetchingNextPage}
            >
              {isFetchingNextPage ? (
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
              ) : null}
              {t.messageList.loadOlderMessages}
            </Button>
          </div>
        )}
        {!parentId && !hasNextPage && messages.length === 0 && channel && (
          <ChannelEmptyState channel={channel && withOtherMembers(channel, currentUserId)} />
        )}
        {threadParent && (
          // No room outside the row: its hover area runs from the header's line
          // to this one, the space inside it (`*:pb-3.5`, like its top).
          <div data-testid="chat-thread-parent" className="mb-2 border-b *:pb-3.5">
            <MessageItem
              message={threadParent}
              channelId={channelId}
              membersMap={membersMap}
              record={record}
            />
          </div>
        )}
        {messages.map((message, index) => {
          const prevMessage = messages[index - 1];
          const showDate = startsNewDay(message, prevMessage);
          const replyToMessage = replyTargetOf(message);
          const startsUnread = message.id === firstUnreadId;
          const isCompact = continuesGroup(index);
          // The next message starts its own group: this one carries the avatar.
          const groupEnd = !continuesGroup(index + 1);

          return (
            <div key={message.id}>
              {showDate && (
                <div data-chat-divider="date" className="flex items-center gap-4 my-4 px-2 md:px-4">
                  <div className="flex-1 border-t" />
                  <span className="text-xs text-muted-foreground font-medium">
                    {new Date(message.createdAt ?? '').toLocaleDateString(getIntlLocale(getLocale()), {
                      weekday: 'long',
                      month: 'long',
                      day: 'numeric',
                    })}
                  </span>
                  <div className="flex-1 border-t" />
                </div>
              )}
              {startsUnread && (
                <div
                  data-chat-divider="unread"
                  role="separator"
                  aria-label={t.unreadSeparator}
                  className="flex items-center gap-2 my-2 px-2 md:px-4"
                >
                  <div className="flex-1 border-t border-red-500 dark:border-red-400" />
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-red-500 dark:text-red-400">
                    {t.unreadSeparator}
                  </span>
                </div>
              )}
              <MessageItem
                message={message}
                compact={isCompact}
                groupEnd={groupEnd}
                showsAuthor={!oneOnOne}
                showChannel={showChannel}
                channelId={channelId}
                membersMap={membersMap}
                replyToMessage={replyToMessage}
                readBy={readByMap.get(message.id)}
                hasActiveCall={hasActiveCall && message.id === lastCallStartedId}
                activeCallId={hasActiveCall && message.id === lastCallStartedId ? activeCallData?.data?.id : undefined}
                call={callHistory.calls.get(message.id)}
                record={record}
              />
            </div>
          );
        })}
      </div>
      {/* Sticks to the bottom of the view without taking up room in the list. */}
      {awayFromBottom && (
        <div className="pointer-events-none sticky bottom-4 z-10 h-0">
          <Button
            variant="outline"
            size="icon"
            onClick={jumpToLatest}
            aria-label={t.messageList.jumpToLatest}
            title={t.messageList.jumpToLatest}
            className="pointer-events-auto absolute bottom-0 right-4 rounded-full shadow-md"
          >
            <ChevronDown className="h-4 w-4" />
          </Button>
        </div>
      )}
    </div>
    </>
  );
}
