import { useCallback, useEffect, lazy, Suspense } from 'react';
import { isGoneError } from '@/lib/api/is-gone-error';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useI18n } from '@/lib/i18n/provider';
import { useTranslations } from '@weldsuite/i18n/client';
import { useParams } from '@/lib/router';
import { useNavigate } from '@tanstack/react-router';
import { useAuth } from '@/lib/auth';
import { usePreviewMode } from '@/contexts/preview-mode-context';
import { useMessageDeepLink } from '../lib/message-search';
import { dmRedirectTarget } from '../lib/dm-redirect';
import { alertsOnEveryMessage, type ChannelNoticeMember } from '../lib/notice-level';
import { useQueryClient } from '@tanstack/react-query';
import { useChannel, isChannelGoneError, useMarkChannelAsRead, weldchatKeys, mergeMessageIntoCache, updateMessageInCache, removeMessageFromCache } from '@/hooks/queries/use-weldchat-queries';
import type { ChatChannel, ChatMessage } from '@/hooks/queries/use-weldchat-queries';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useWeldChatRoom } from '@/hooks/weldchat/use-weldchat-room';
import { useWeldChatMessagesRealtime, type WeldChatRealtimeMessage, type WeldChatRealtimeMessageUpdate } from '@/hooks/weldchat/use-weldchat-messages-realtime';
import { useWeldChatRealtime } from '@/hooks/weldchat/use-weldchat-realtime';
import { useWeldChatPresence } from '@/hooks/weldchat/use-weldchat-presence';
import { useMarkReadOnOpen } from '@/hooks/weldchat/use-mark-read-on-open';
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

export default function ChannelPage() {
  const { t } = useI18n();
  const st = useTranslations();
  const { channelId } = useParams<{ channelId: string }>();
  const { targetMessageId, clearTarget } = useMessageDeepLink();
  const navigate = useNavigate();
  const { userId: currentUserId } = useAuth();
  // The preview mirror (`/preview/weldchat/*`) has no DM routes to hand over to.
  const inPreview = usePreviewMode() !== null;
  const { data, isLoading, error: channelError, refetch } = useChannel(channelId);
  const queryClient = useQueryClient();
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

    // Auto mark as read when new message arrives and tab is focused
    if (!document.hidden) {
      markAsRead(channelId);
    }

    // OS / browser toast when the app is in the background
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
  }, [channelId, currentUserId, queryClient, markAsRead, st]);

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

  // Deleted while open (here or by someone else): the query keeps its last good
  // data, which would leave the header, list and composer up, polling and
  // sending into a channel that no longer exists. Show it as not found instead.
  const channel = isChannelGoneError(channelError) ? undefined : data?.data;
  const isDmChannel = channel?.type === 'dm' && !inPreview;

  // A DM is shown by the DM routes (header, member panel), never by this channel
  // page. Message links carry the DM's channel id, so hand the link over to the
  // proper DM page and keep `msg`.
  useEffect(() => {
    if (!channel || !isDmChannel || !currentUserId) return;
    // `GET /channels/:id` returns `members` (the caller included), not `otherMembers`.
    const target = dmRedirectTarget(channel.members as Array<{ userId?: string }> | undefined, currentUserId);
    if (target.kind === 'dm') {
      void navigate({ to: '/weldchat/dm/$userId', params: { userId: target.userId }, search: { msg: targetMessageId }, replace: true });
    } else {
      void navigate({ to: '/weldchat/dm/group/$channelId', params: { channelId }, search: { msg: targetMessageId }, replace: true });
    }
  }, [channel, isDmChannel, currentUserId, channelId, targetMessageId, navigate]);

  useBreadcrumbs([
    { label: st('sweep.weldchat.breadcrumb.chat'), href: '/weldchat' },
    ...channelCrumbs(channel, st, currentUserId),
  ]);

  if (isLoading || isDmChannel) return <ChatPageSkeleton />;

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
        {t.weldchat.dm.channelNotFound}
      </div>
    );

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
        <ChatDropZone channelId={channelId} targetName={channel.name ? `#${channel.name}` : null}>
          <ChannelHeader channel={channel} />
          <PinnedMessagesBar channelId={channelId} />
          {/* Keyed by channel: the list's scroll/jump state and the composer's
              text and draft belong to one channel, never carried to the next.
              The two keys must differ: siblings sharing a key leave the old
              channel's list behind in the DOM on a switch (React drops it from
              its tree without removing it), stacked above the next channel
              and above a call started there. */}
          <MessageList key={`list:${channelId}`} channelId={channelId} client={client} targetMessageId={targetMessageId} onTargetHandled={clearTarget} unreadMarker={unreadMarker} />
          {channel.isArchived ? (
            <ArchivedChannelNotice key={`archived:${channelId}`} channelId={channelId} />
          ) : (
            <MessageInput key={`input:${channelId}`} channelId={channelId} client={client} />
          )}
        </ChatDropZone>
      )}
    </div>
  );
}
