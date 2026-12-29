import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth';
import { weldchatKeys } from '@/hooks/queries/use-weldchat-queries';
import { findDmChannelIdForUser } from '@/app/weldchat/lib/dm-links';
import type { DmConversation } from '@/app/weldchat/lib/conversation-list';

/**
 * Where `navigate` opens the 1:1 DM with someone. A DM you already have opens
 * at its own address, the route every conversation shares, so an open chat
 * changes in place; `/weldchat/dm/<userId>` starts one with someone new.
 */
export function useDmLink() {
  const queryClient = useQueryClient();
  const { userId: selfId } = useAuth();

  return useCallback(
    (userId: string) => {
      const dms = queryClient.getQueryData<{ data?: DmConversation[] }>(weldchatKeys.dms())?.data ?? [];
      const channelId = findDmChannelIdForUser(dms, userId, selfId);
      return channelId
        ? ({ to: '/weldchat/$channelId', params: { channelId } } as const)
        : ({ to: '/weldchat/dm/$userId', params: { userId } } as const);
    },
    [queryClient, selfId],
  );
}
