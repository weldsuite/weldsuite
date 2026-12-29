import { useCallback, useEffect, useMemo, lazy, Suspense } from 'react';
import { isGoneError } from '@/lib/api/is-gone-error';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useI18n } from '@/lib/i18n/provider';
import { useTranslations } from '@weldsuite/i18n/client';
import { useParams } from '@/lib/router';
import { useAuth } from '@/lib/auth';
import { useMessageDeepLink } from '../lib/message-search';
import { isPendingInvitee } from '../lib/dm-availability';
import { groupDmName, withOtherMembers, type ChannelWithOthers } from '../lib/other-members';
import { alertsOnEveryMessage, type ChannelNoticeMember } from '../lib/notice-level';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useChannel, useWorkspaceMembers, isChannelGoneError, useMarkChannelAsRead, weldchatKeys, mergeMessageIntoCache, updateMessageInCache, removeMessageFromCache } from '@/hooks/queries/use-weldchat-queries';
import type { ChatChannel, ChatMessage } from '@/hooks/queries/use-weldchat-queries';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useWeldChatRoom } from '@/hooks/weldchat/use-weldchat-room';
import { useWeldChatMessagesRealtime, type WeldChatRealtimeMessage, type WeldChatRealtimeMessageUpdate } from '@/hooks/weldchat/use-weldchat-messages-realtime';
import { useWeldChatRealtime } from '@/hooks/weldchat/use-weldchat-realtime';
import { useWeldChatPresence } from '@/hooks/weldchat/use-weldchat-presence';
import { useMarkReadOnOpen } from '@/hooks/weldchat/use-mark-read-on-open';
import { useObjectPanel } from '@/components/object-panel';
import { useEntitySheet } from '@/components/entity-sheet/use-entity-sheet';
import { useWeldChatCall } from '@/contexts/weldchat-call-context';
import { ChannelHeader } from '../components/channel-header';
import { getRecordChatTypeInfo } from '../lib/record-chat-types';
import { PinnedMessagesBar } from '../components/pinned-messages-bar';
import { MessageList } from '../components/message-list';
import { MessageInput } from '../components/message-input';
import { ArchivedChannelNotice } from '../components/archived-channel-notice';
// Lazy + dynamic-only: keeps call-overlay.tsx out of this route's chunk so the
// module is imported the SAME way app-shell imports it (dynamically). A mixed
// static+dynamic import of the same module lets the CI build fold it into a
// route/entry chunk, breaking app-shell's lazy import().
const InlineCallView = lazy(() =>
  import('../components/call-overlay').then((m) => ({ default: m.InlineCallView })),
);
import { ChatPageSkeleton } from '../components/chat-page-skeleton';
import { ChatDropZone } from '../components/chat-drop-zone';
import { useChatContext } from '../components/chat-context';
import {
  notificationKeys,
  type NotificationPreferences,
} from '@/hooks/queries/use-notifications-queries';
import {
  isDesktopChannelEnabled,
  showOsNotification,
} from '@/lib/desktop-notifications';
import { isInlineCall, isReturningFromCall, RETURN_FROM_CALL_CLASS } from '../lib/inline-call';
import { channelCrumbLabel, type CrumbChannel } from '../lib/channel-crumb';
import { cn } from '@/lib/utils';

/** Breadcrumbs after "Chat": "Companies › Acme" for a record chat, "#general" for a channel. */
function channelCrumbs(
  channel: ChatChannel | undefined,
  st: (path: string) => string,
  selfUserId: string | null | undefined,
): Array<{ label: string }> {
  if (!channel) return [];
  if (channel.type === 'entity') {
    const info = getRecordChatTypeInfo(channel.entityType);
    const name = { label: channel.entityDisplayName || channel.name || '' };
    return info ? [{ label: st(info.groupLabelKey) }, name] : [name];
  }
  return [{ label: channelCrumbLabel(channel as CrumbChannel, selfUserId, st('sweep.weldchat.dmConversation.defaultName')) }];
}

/** The channel or DM as the conversation list has it (a record chat isn't in these lists). */
function listedChannel(queryClient: QueryClient, channelId: string): ChannelWithOthers | undefined {
  for (const key of [weldchatKeys.channels(), weldchatKeys.dms()]) {
    const rows = queryClient.getQueryData<{ data?: ChannelWithOthers[] }>(key)?.data;
    const row = rows?.find((r) => r.id === channelId);
    if (row) return row;
  }
  return undefined;
}

/** The open conversation and, for a DM, whom it is with. */
function useOpenConversation(channelId: string, currentUserId: string | null | undefined) {
  const { data, isLoading, error, refetch } = useChannel(channelId);
  const queryClient = useQueryClient();

  // Deleted while open (here or by someone else): the query keeps its last good
  // data, which would leave the header, list and composer up, polling and
  // sending into a channel that no longer exists. Show it as not found instead.
  const isGone = isChannelGoneError(error);
  // Until it has loaded, the row the conversation list already has.
  const loaded = data?.data ?? (isLoading ? listedChannel(queryClient, channelId) : undefined);
  const channel = useMemo(
    () => (loaded && !isGone ? withOtherMembers(loaded, currentUserId) : undefined),
    [loaded, isGone, currentUserId],
  );
  const isDirect = channel?.type === 'dm' || channel?.type === 'group';
  const others = channel?.otherMembers ?? [];
  const isOneToOne = channel?.type === 'dm' && others.length <= 1;
  // A DM with yourself has no other member.
  const dmUserId = isOneToOne ? (others[0]?.userId ?? currentUserId) : null;

  return { channel, wasDm: data?.data?.type === 'dm', isLoading, error, refetch, isDirect, isOneToOne, dmUserId };
}

/** Whether someone was invited to the workspace but hasn't accepted yet. */
function useIsInvitee(userId: string | null | undefined): boolean {
  const { data } = useWorkspaceMembers();
  if (!userId) return false;
  return isPendingInvitee({ userId, status: data?.data?.find((m) => m.userId === userId)?.status });
}

/**
 * The other person of a 1:1 DM: opens their member panel (the registered
 * `team-member` object panel), which never opens on its own, and closes it when
 * an entity sheet (an `@customer` mention's detail) or the bookmarks / filters
 * panel opens, as two panels would stack.
 */
function useMemberPanel(enabled: boolean, userId: string | null | undefined): () => void {
  const { open: openObjectPanel, closeAll: closeAllObjectPanels } = useObjectPanel();
  const { isOpen: isEntitySheetOpen, close: closeEntitySheet } = useEntitySheet();
  const { rightPanel } = useChatContext();
  const isOverlayPanelOpen = rightPanel === 'bookmarks' || rightPanel === 'filters';

  useEffect(() => {
    if (enabled && (isEntitySheetOpen || isOverlayPanelOpen)) closeAllObjectPanels();
  }, [enabled, isEntitySheetOpen, isOverlayPanelOpen, closeAllObjectPanels]);

  return () => {
    if (!userId) return;
    window.dispatchEvent(new CustomEvent('member-detail-panel-user-toggle'));
    if (isEntitySheetOpen) closeEntitySheet();
    openObjectPanel({ type: 'team-member', id: userId });
  };
}

/**
 * An open conversation: a channel, a DM, a group DM or a record chat. They share
 * one route, so going from one to another changes the chat in place.
 */
export default function ChannelPage() {
  const { t } = useI18n();
  const st = useTranslations();
  const { channelId } = useParams<{ channelId: string }>();
  const { targetMessageId, clearTarget } = useMessageDeepLink();
  const { userId: currentUserId } = useAuth();
  const { channel, wasDm, isLoading, error: channelError, refetch, isDirect, isOneToOne, dmUserId } =
    useOpenConversation(channelId, currentUserId);
  const isInvitee = useIsInvitee(dmUserId);
  const queryClient = useQueryClient();
  const openMemberPanel = useMemberPanel(isOneToOne, dmUserId);
  const { mutate: markAsRead } = useMarkChannelAsRead();
  const { setActiveChannelId } = useChatContext();

  useEffect(() => {
    setActiveChannelId(channelId ?? null);
    return () => setActiveChannelId(null);
  }, [channelId, setActiveChannelId]);

  // Mark the channel read on open; the answer says where the new messages start.
  const unreadMarker = useMarkReadOnOpen(channelId);

  // Shared Chat SDK room for messages, typing, and presence
  const { client } = useWeldChatRoom(channelId);

  // Chat SDK message subscription — merges into TanStack Query cache
  const onMessageCreated = useCallback((message: WeldChatRealtimeMessage) => {
    mergeMessageIntoCache(queryClient, channelId, message as unknown as ChatMessage);
    queryClient.invalidateQueries({ queryKey: weldchatKeys.channels() });
    if (isDirect) void queryClient.invalidateQueries({ queryKey: weldchatKeys.dms() });

    // Auto mark as read when new message arrives and tab is focused
    if (!document.hidden) {
      markAsRead(channelId);
    }

    // OS / browser toast when the app is in the background. A direct message
    // has a notification of its own, which shows one.
    if (isDirect) return;
    const roster = queryClient.getQueryData<{ data?: { members?: ChannelNoticeMember[] } }>(
      weldchatKeys.channelDetail(channelId),
    );
    if (message.authorName && alertsOnEveryMessage(roster?.data?.members, currentUserId)) {
      const prefs = queryClient.getQueryData<NotificationPreferences>(
        notificationKeys.preferences(),
      );
      if (isDesktopChannelEnabled(prefs, 'weldchat')) {
        void showOsNotification({
          title: message.authorName,
          body: message.content?.substring(0, 100) ?? st('sweep.weldchat.channelPage.newMessage'),
          tag: `chat-${channelId}-${message.id}`,
          actionUrl: `/weldchat/${channelId}`,
          silent: prefs?.soundEnabled === false,
          playSound: prefs?.soundEnabled !== false,
        });
      }
    }
  }, [channelId, currentUserId, isDirect, queryClient, markAsRead, st]);

  const onMessageUpdated = useCallback((message: WeldChatRealtimeMessageUpdate) => {
    updateMessageInCache(queryClient, channelId, message.id, message as unknown as Record<string, unknown>);
  }, [channelId, queryClient]);

  const onMessageDeleted = useCallback((messageId: string) => {
    removeMessageFromCache(queryClient, channelId, messageId);
  }, [channelId, queryClient]);

  useWeldChatMessagesRealtime(client, channelId, {
    onMessageCreated,
    onMessageUpdated,
    onMessageDeleted,
  });

  // Raw pub/sub for reactions, pins, members, calls
  useWeldChatRealtime(client, { channelId });

  // Presence via shared room
  useWeldChatPresence(client);

  const { status: callStatus, channelId: callChannelId, isFullscreen, isPiP } = useWeldChatCall();

  useBreadcrumbs([
    { label: st('sweep.weldchat.breadcrumb.chat'), href: '/weldchat' },
    ...channelCrumbs(channel, st, currentUserId),
  ]);

  if (isLoading && !channel) return <ChatPageSkeleton />;

  // A DM made with an invitee before the server refused them doesn't open.
  if (isInvitee)
    return (
      <div className="flex items-center justify-center h-full px-6 text-center text-muted-foreground">
        {t.weldchat.dm.invitationPending}
      </div>
    );

  // Not loaded (the server is briefly away) is not the same as deleted.
  if (!channel && !isGoneError(channelError))
    return (
      <div className="flex h-full items-center justify-center p-6">
        <ErrorState onRetry={() => void refetch()} />
      </div>
    );

  if (!channel)
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground">
        {wasDm ? t.weldchat.dm.conversationNotFound : t.weldchat.dm.channelNotFound}
      </div>
    );

  const channelName = channel.name ? `#${channel.name}` : null;
  const targetName = isDirect ? groupDmName(channel, st('sweep.weldchat.dmConversation.defaultName')) : channelName;
  const call = { status: callStatus, channelId: callChannelId, isFullscreen, isPiP };
  const isInCall = isInlineCall(call, channelId);
  // When the call ends the chat comes straight back, fading in where the call was.
  const returningFromCall = isReturningFromCall(call, channelId);

  return (
    <div className={cn('flex flex-col h-full', returningFromCall && RETURN_FROM_CALL_CLASS)}>
      {isInCall ? (
        <Suspense fallback={null}>
          <InlineCallView />
        </Suspense>
      ) : (
        // The whole conversation, header included, takes dropped files (see ChatDropZone).
        <ChatDropZone channelId={channelId} targetName={targetName}>
          <ChannelHeader channel={channel} onOpenMemberPanel={openMemberPanel} />
          <PinnedMessagesBar channelId={channelId} />
          {/* Keyed by channel: the list's scroll/jump state and the composer's
              text and draft belong to one channel, never carried to the next.
              The two keys must differ: siblings sharing a key leave the old
              channel's list behind in the DOM on a switch (React drops it from
              its tree without removing it), stacked above the next channel
              and above a call started there. */}
          <MessageList key={`list:${channelId}`} channelId={channelId} client={client} targetMessageId={targetMessageId} onTargetHandled={clearTarget} unreadMarker={unreadMarker} oneOnOne={isOneToOne} />
          {channel.isArchived && !isDirect ? (
            <ArchivedChannelNotice key={`archived:${channelId}`} channelId={channelId} />
          ) : (
            <MessageInput key={`input:${channelId}`} channelId={channelId} client={client} />
          )}
        </ChatDropZone>
      )}
    </div>
  );
}
