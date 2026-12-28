import { useMemo } from 'react';
import { useTranslations } from '@weldsuite/i18n/client';
import { useChannels, useDmChannels, useRecordChats } from '@/hooks/queries/use-weldchat-queries';
import { useUser } from '@/lib/auth';
import { buildConversations, type ConversationEntry, type DmConversation } from '../lib/conversation-list';
import { uniqueRows } from '../lib/record-chat-groups';
import { useChatSections } from './use-chat-sections';

export interface Conversations {
  entries: ConversationEntry[];
  /** The first answers are still on their way. */
  isLoading: boolean;
  /** Nothing to show because loading failed: not the same as having no conversations. */
  failed: boolean;
  retry: () => void;
  /** More followed record chats are on the server. */
  hasMoreRecordChats: boolean;
  loadMoreRecordChats: () => void;
  isLoadingMoreRecordChats: boolean;
}

/**
 * Every conversation of the signed-in user as one list, newest first: the
 * channels, the DMs and group DMs, and the record chats they follow.
 */
export function useConversations(enabled = true): Conversations {
  const st = useTranslations();
  const { user } = useUser();
  const channels = useChannels(enabled);
  const dms = useDmChannels(enabled);
  const records = useRecordChats(undefined, { filter: 'following', enabled });
  const { channelSectionMap } = useChatSections(enabled);

  const selfName = user?.fullName || user?.primaryEmailAddress?.emailAddress || '';
  const selfId = user?.id ?? null;
  const recordPages = records.data?.pages;

  const entries = useMemo(() => {
    if (!enabled) return [];
    return buildConversations({
      channels: channels.data?.data ?? [],
      dms: (dms.data?.data ?? []) as DmConversation[],
      recordChats: uniqueRows(recordPages ?? []),
      sectionOf: (id) => channelSectionMap[id] ?? null,
      selfId,
      labels: {
        selfDm: selfName
          ? st('sweep.weldchat.sidebar.selfDmLabel', { name: selfName })
          : st('sweep.weldchat.sidebar.selfDmFallback'),
        directMessage: st('sweep.weldchat.sidebar.directMessageDisplayFallback'),
        unknownMember: st('sweep.weldchat.sidebar.unknownMember'),
        group: st('sweep.weldchat.channelEmptyState.groupFallback'),
      },
    });
  }, [enabled, channels.data, dms.data, recordPages, channelSectionMap, selfId, selfName, st]);

  return {
    entries,
    isLoading: enabled && (channels.isLoading || dms.isLoading),
    failed: (channels.isError && !channels.data) || (dms.isError && !dms.data),
    retry: () => {
      if (channels.isError) void channels.refetch();
      if (dms.isError) void dms.refetch();
    },
    hasMoreRecordChats: !!records.hasNextPage,
    loadMoreRecordChats: () => {
      void records.fetchNextPage();
    },
    isLoadingMoreRecordChats: records.isFetchingNextPage,
  };
}
