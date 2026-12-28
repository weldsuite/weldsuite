import { useCallback, useEffect, useMemo, lazy, Suspense } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import { useTranslations } from '@weldsuite/i18n/client';
import { useParams } from '@tanstack/react-router';
import { useMessageDeepLink } from '../lib/message-search';
import { useQueryClient } from '@tanstack/react-query';
import { useChannel, useMarkChannelAsRead, weldchatKeys, mergeMessageIntoCache, updateMessageInCache, removeMessageFromCache } from '@/hooks/queries/use-weldchat-queries';
import type { ChatMessage } from '@/hooks/queries/use-weldchat-queries';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useWeldChatRoom } from '@/hooks/weldchat/use-weldchat-room';
import { useWeldChatMessagesRealtime, type WeldChatRealtimeMessage, type WeldChatRealtimeMessageUpdate } from '@/hooks/weldchat/use-weldchat-messages-realtime';
import { useWeldChatRealtime } from '@/hooks/weldchat/use-weldchat-realtime';
import { useWeldChatPresence } from '@/hooks/weldchat/use-weldchat-presence';
import { useMarkReadOnOpen } from '@/hooks/weldchat/use-mark-read-on-open';
import { ChannelHeader } from '../components/channel-header';
import { ChatDropZone } from '../components/chat-drop-zone';
import { PinnedMessagesBar } from '../components/pinned-messages-bar';
import { MessageList } from '../components/message-list';
import { MessageInput } from '../components/message-input';
import { ChatPageSkeleton } from '../components/chat-page-skeleton';
import { useWeldChatCall } from '@/contexts/weldchat-call-context';
// Lazy + dynamic-only — see channel/page.tsx for the why (avoids a mixed
// static+dynamic import of call-overlay that the CI build mis-chunks).
const InlineCallView = lazy(() =>
  import('../components/call-overlay').then((m) => ({ default: m.InlineCallView })),
);
import { useChatContext } from '../components/chat-context';
import { isInlineCall, isReturningFromCall, RETURN_FROM_CALL_CLASS } from '../lib/inline-call';
import { cn } from '@/lib/utils';
import { useAuth } from '@/lib/auth';
import { groupDmName, withOtherMembers } from '../lib/other-members';

export default function GroupConversationPage() {
  const { t } = useI18n();
  const st = useTranslations();
  const { channelId } = useParams({ from: '/weldchat/dm/group/$channelId' });
  const { targetMessageId, clearTarget } = useMessageDeepLink();
  const { data, isLoading } = useChannel(channelId);
  const queryClient = useQueryClient();
  const { mutate: markAsRead } = useMarkChannelAsRead();

  const { status: callStatus, channelId: callChannelId, isFullscreen, isPiP } = useWeldChatCall();
  const { setActiveChannelId } = useChatContext();
  const { userId } = useAuth();
  const channel = useMemo(() => (data?.data ? withOtherMembers(data.data, userId) : undefined), [data, userId]);
  const groupName = groupDmName(channel, st('sweep.weldchat.groupConversation.defaultName'));
  const call = { status: callStatus, channelId: callChannelId, isFullscreen, isPiP };
  const isInCall = isInlineCall(call, channelId);
  // When the call ends the chat comes straight back, fading in where the call was.
  const returningFromCall = isReturningFromCall(call, channelId);

  useEffect(() => {
    setActiveChannelId(channelId ?? null);
    return () => setActiveChannelId(null);
  }, [channelId, setActiveChannelId]);

  useBreadcrumbs([
    { label: st('sweep.weldchat.breadcrumb.chat'), href: '/weldchat' },
    ...(channel ? [{ label: groupName }] : []),
  ]);

  const { client } = useWeldChatRoom(channelId ?? null);

  // Mark the group read on open; the answer says where the new messages start.
  const unreadMarker = useMarkReadOnOpen(channelId);

  const onMessageCreated = useCallback((message: WeldChatRealtimeMessage) => {
    if (!channelId) return;
    mergeMessageIntoCache(queryClient, channelId, message as unknown as ChatMessage);
    queryClient.invalidateQueries({ queryKey: weldchatKeys.channels() });
    queryClient.invalidateQueries({ queryKey: weldchatKeys.dms() });

    if (!document.hidden) {
      markAsRead(channelId);
    }
  }, [channelId, queryClient, markAsRead]);

  const onMessageUpdated = useCallback((message: WeldChatRealtimeMessageUpdate) => {
    if (!channelId) return;
    updateMessageInCache(queryClient, channelId, message.id, message as unknown as Record<string, unknown>);
  }, [channelId, queryClient]);

  const onMessageDeleted = useCallback((messageId: string) => {
    if (!channelId) return;
    removeMessageFromCache(queryClient, channelId, messageId);
  }, [channelId, queryClient]);

  useWeldChatMessagesRealtime(client, channelId ?? null, {
    onMessageCreated,
    onMessageUpdated,
    onMessageDeleted,
  });

  useWeldChatRealtime(client, { channelId });
  useWeldChatPresence(client);

  if (isLoading || !channelId) return <ChatPageSkeleton />;

  if (!channel)
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground">
        {t.weldchat.dm.conversationNotFound}
      </div>
    );

  return (
    <div className={cn('flex flex-col h-full', returningFromCall && RETURN_FROM_CALL_CLASS)}>
      {isInCall ? (
        <Suspense fallback={null}>
          <InlineCallView />
        </Suspense>
      ) : (
        // The whole conversation, header included, takes dropped files (see ChatDropZone).
        <ChatDropZone
          channelId={channelId}
          targetName={groupName}
        >
          <ChannelHeader channel={channel} />
          <PinnedMessagesBar channelId={channelId} />
          {/* Distinct keys per sibling: see channel/page.tsx. */}
          <MessageList key={`list:${channelId}`} channelId={channelId} client={client} targetMessageId={targetMessageId} onTargetHandled={clearTarget} unreadMarker={unreadMarker} />
          <MessageInput key={`input:${channelId}`} channelId={channelId} client={client} />
        </ChatDropZone>
      )}
    </div>
  );
}
