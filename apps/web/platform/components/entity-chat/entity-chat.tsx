import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useUser } from '@/lib/auth';
import { useCurrentUserAvatar } from '@/hooks/use-member-avatar';
import { weldchatEntityApi, type EntityChannel } from '@/lib/api/domains/weldchat-entity';
import { MessageItem } from '@/app/weldchat/components/message-item';
import { MessageList } from '@/app/weldchat/components/message-list';
import { MessageInput } from '@/app/weldchat/components/message-input';
import {
  mergeMessageIntoCache,
  updateMessageInCache,
  removeMessageFromCache,
  useWorkspaceMembers,
  weldchatKeys,
  type ChatMessage,
} from '@/hooks/queries/use-weldchat-queries';
import { useWeldChatRoom } from '@/hooks/weldchat/use-weldchat-room';
import { useWeldChatMessagesRealtime } from '@/hooks/weldchat/use-weldchat-messages-realtime';
import type { WeldChatRealtimeMessage, WeldChatRealtimeMessageUpdate } from '@/hooks/weldchat/use-weldchat-messages-realtime';
import type { MessageItemMessage } from '@/app/weldchat/components/message-item';
import { useWeldChatRealtime } from '@/hooks/weldchat/use-weldchat-realtime';
import { useWeldChatPresence } from '@/hooks/weldchat/use-weldchat-presence';
import {
  ChatContext,
  type ChatContextValue,
  type RightPanel,
  type ReplyTo,
  type EditingMessage,
  type ChatFilters,
} from '@/app/weldchat/components/chat-context';
import { EntityChatHeader } from './entity-chat-header';
import { RecordChatPanelBar } from '@/app/weldchat/components/record-chat-panel-bar';
import { useTranslations } from '@weldsuite/i18n/client';

interface EntityChatProps {
  entityType: string;
  entityId: string;
  /** Display name shown in the header when the channel hasn't been created
   *  yet. Once the channel exists, its own name takes over. */
  fallbackName?: string;
  /** Hide the voice/video call buttons in the header. */
  hideCallButtons?: boolean;
  /** Hide the entire header (title + call buttons). */
  hideHeader?: boolean;
  /** Custom header rendered inside the ChatContext provider — lets the
   *  caller include filter / bookmark buttons that depend on chat context. */
  headerSlot?: React.ReactNode;
}

const entityChannelQueryKey = (entityType: string, entityId: string) => ['entity-channel', entityType, entityId];

/**
 * The chat channel of an entity, or `null` while it has none. The channel is
 * created lazily by the first message, so "has a channel" also answers "has
 * this entity's chat ever had a message" for callers outside the chat.
 */
export function useEntityChannel(entityType: string, entityId: string) {
  return useQuery<EntityChannel | null>({
    queryKey: entityChannelQueryKey(entityType, entityId),
    queryFn: () => weldchatEntityApi.getEntityChannel(entityType, entityId),
    retry: false,
  });
}

/**
 * Generic entity-chat surface. Renders the same WeldChat `MessageList` +
 * composer regardless of whether the channel already exists or is being
 * lazily created on first message — the visual layout is identical in
 * both states. Used by any entity that wants its own chat: tasks,
 * projects, and anything added to the server-side provider registry.
 */
export function EntityChat({ entityType, entityId, fallbackName, hideCallButtons, hideHeader, headerSlot }: Readonly<EntityChatProps>) {
  const t = useTranslations();
  const queryClient = useQueryClient();
  const { user } = useUser();
  const [replyTo, setReplyTo] = useState<ReplyTo | null>(null);
  const [editingMessage, setEditingMessage] = useState<EditingMessage | null>(null);
  const [filters, setFilters] = useState<ChatFilters>({
    type: 'all',
    search: '',
    from: [],
    date: undefined,
  });

  // ChatContext hoisted to cover both the no-channel optimistic view and
  // the live channel view, so MessageItem renders identically in both.
  const ctx = useMemo<ChatContextValue>(
    () => ({
      activeChannelId: null,
      setActiveChannelId: () => {},
      rightPanel: null as RightPanel,
      setRightPanel: () => {},
      threadMessageId: null,
      openThread: () => {},
      closeThread: () => {},
      replyTo,
      setReplyTo,
      editingMessage,
      setEditingMessage,
      filters,
      setFilters,
      selectedProfileUserId: null,
      openUserProfile: () => {},
      closeUserProfile: () => {},
      selectedAgentProfileId: null,
      openAgentProfile: () => {},
      closeAgentProfile: () => {},
    }),
    [replyTo, editingMessage, filters],
  );

  const channelQueryKey = useMemo(
    () => entityChannelQueryKey(entityType, entityId),
    [entityType, entityId],
  );
  const channelQuery = useEntityChannel(entityType, entityId);

  const channel = channelQuery.data ?? null;
  // The channel this composer created with its first message: only then does
  // the live chat's composer take focus (it replaces the one being typed in).
  // Otherwise the side chat never takes focus from the record next to it.
  const [createdChannelId, setCreatedChannelId] = useState<string | null>(null);
  // A failed channel lookup has no data, so each refetch is a fresh "loading":
  // showing the loader again would remount the composer under the user. So
  // the loader shows only until the first lookup of this record settles;
  // the shell is not remounted per record (a task panel moving between tasks).
  const settledFor = `${entityType}:${entityId}`;
  const [settledKey, setSettledKey] = useState<string | null>(null);
  if (settledKey !== settledFor && !channelQuery.isLoading) setSettledKey(settledFor);
  const settled = settledKey === settledFor;

  if (channelQuery.isLoading && !settled) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        {t('sweep.weldchat.entityChat.loadingChat')}
      </div>
    );
  }

  const headerName = channel?.name || channel?.entityDisplayName || fallbackName || t('sweep.weldchat.entityChat.defaultChatName');

  return (
    <ChatContext.Provider value={ctx}>
      <div className="flex h-full min-h-0 flex-col">
        {!hideHeader && (
          <EntityChatHeader name={headerName} channelId={channel?.id ?? null} hideCallButtons={hideCallButtons} />
        )}
        {headerSlot}
        <RecordChatPanelBar entityType={entityType} entityId={entityId} channelId={channel?.id} />
        <div className="flex min-h-0 flex-1 flex-col">
          {channel ? (
            <EmbeddedChannelChat key={channel.id} channelId={channel.id} autoFocus={channel.id === createdChannelId} />
          ) : (
            <FirstMessageComposer
              key={settledFor}
              entityType={entityType}
              entityId={entityId}
              currentUser={user}
              onSent={(createdChannel, message) => {
                setCreatedChannelId(createdChannel.id);
                queryClient.setQueryData(channelQueryKey, createdChannel);
                queryClient.setQueryData(weldchatKeys.messages(createdChannel.id), {
                  pages: [{ data: { messages: [message], hasMore: false, nextCursor: null } }],
                  pageParams: [undefined],
                });
                queryClient.invalidateQueries({ queryKey: weldchatKeys.channels() });
              }}
            />
          )}
        </div>
      </div>
    </ChatContext.Provider>
  );
}

// ---------------------------------------------------------------------------

function FirstMessageComposer({
  entityType,
  entityId,
  currentUser,
  onSent,
}: Readonly<{
  entityType: string;
  entityId: string;
  currentUser: ReturnType<typeof useUser>['user'];
  onSent: (channel: EntityChannel, message: MessageItemMessage) => void;
}>) {
  const t = useTranslations();
  const selfAvatar = useCurrentUserAvatar();
  const { data: membersData } = useWorkspaceMembers();
  const membersMap = useMemo(() => {
    const map = new Map<string, string>();
    const list: Array<{ userId?: string; name?: string }> = membersData?.data ?? [];
    for (const m of list) if (m?.userId && m?.name) map.set(m.userId, m.name);
    return map;
  }, [membersData]);

  const [pending, setPending] = useState<MessageItemMessage[]>([]);

  const sendMutation = useMutation({
    mutationFn: (payload: { content: string; mentions: string[] }) =>
      weldchatEntityApi.sendEntityMessage(entityType, entityId, {
        content: payload.content,
        mentions: payload.mentions,
      }),
    onSuccess: (result) => {
      onSent(result.channel, result.message);
    },
  });

  return (
    // `flex-1 min-h-0`, not `h-full`: it fills the column its parent lays out (the
    // parent is always a flex column here), however short that column is.
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col min-h-full py-4">
          <div className="flex-1" />
          {pending.map((msg) => (
            <MessageItem key={msg.id} message={msg} membersMap={membersMap} />
          ))}
        </div>
      </div>
      <MessageInput
        channelId=""
        autoFocus={false}
        agentsJoinOnSend
        unsentKey={`first-message:${entityType}:${entityId}`}
        placeholder={t('sweep.weldchat.entityChat.messagePlaceholder')}
        onSubmitOverride={async (payload) => {
          const id = `opt_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
          const optimistic: MessageItemMessage = {
            id,
            channelId: '',
            authorId: currentUser?.id ?? '',
            authorName: currentUser?.fullName || currentUser?.firstName || t('sweep.weldchat.entityChat.you'),
            authorAvatar: selfAvatar ?? null,
            content: payload.content,
            htmlContent: undefined,
            type: 'message',
            parentId: undefined,
            reactions: {},
            mentions: payload.mentions,
            attachments: payload.attachments.length > 0 ? (payload.attachments as unknown as ChatMessage['attachments']) : undefined,
            hasAttachments: payload.attachments.length > 0,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            _optimistic: true,
          };
          setPending((prev) => [...prev, optimistic]);
          try {
            await sendMutation.mutateAsync({
              content: payload.content,
              mentions: payload.mentions,
            });
          } catch (err) {
            setPending((prev) => prev.filter((m) => m.id !== id));
            throw err;
          }
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------

function EmbeddedChannelChat({ channelId, autoFocus }: Readonly<{ channelId: string; autoFocus: boolean }>) {
  const t = useTranslations();
  const queryClient = useQueryClient();

  const { client } = useWeldChatRoom(channelId);

  useWeldChatMessagesRealtime(client, channelId, {
    onMessageCreated: (message: WeldChatRealtimeMessage) => {
      mergeMessageIntoCache(queryClient, channelId, message as unknown as ChatMessage);
    },
    onMessageUpdated: (message: WeldChatRealtimeMessageUpdate) => {
      updateMessageInCache(queryClient, channelId, message.id, message as unknown as Record<string, unknown>);
    },
    onMessageDeleted: (messageId: string) => {
      removeMessageFromCache(queryClient, channelId, messageId);
    },
  });
  useWeldChatRealtime(client, { channelId });
  useWeldChatPresence(client);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <MessageList channelId={channelId} client={client} />
      <MessageInput
        channelId={channelId}
        client={client}
        autoFocus={autoFocus}
        placeholder={t('sweep.weldchat.entityChat.messagePlaceholder')}
      />
    </div>
  );
}
