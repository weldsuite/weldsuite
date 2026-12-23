/**
 * WeldChat Real-time Hook — @weldsuite/realtime
 *
 * Handles real-time events for reactions, pins, member changes,
 * channel updates, read receipts, clip transcripts, and call events
 * via the ChatRoom Durable Object.
 *
 * User-level events (mentions, new DMs, unread) are handled via
 * WorkspaceHub topic subscriptions.
 */

import { useEffect, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useUser } from '@/lib/auth';
import { weldchatKeys, updateClipTranscriptInCache, affectsRecordChats } from '../queries/use-weldchat-queries';
import { weldchatExtrasKeys } from '../queries/use-weldchat-extras-queries';
import { useTopic } from '@weldsuite/realtime/react';
import type { RoomClient } from '@weldsuite/realtime/client';

interface UseWeldChatRealtimeOptions {
  channelId?: string;
  onReactionChanged?: (data: unknown) => void;
}

export function useWeldChatRealtime(
  client: RoomClient | null,
  options: UseWeldChatRealtimeOptions = {},
) {
  const queryClient = useQueryClient();
  const { channelId, onReactionChanged } = options;

  useEffect(() => {
    if (!client || !channelId) return;

    const unsubs: Array<() => void> = [];

    // Reactions
    unsubs.push(
      client.on('reaction', (event) => {
        queryClient.invalidateQueries({ queryKey: weldchatKeys.messages(channelId) });
        onReactionChanged?.(event);
      }),
      // Pins
      client.on('pin', () => {
        queryClient.invalidateQueries({ queryKey: weldchatKeys.pinnedMessages(channelId) });
        queryClient.invalidateQueries({ queryKey: weldchatKeys.messages(channelId) });
      }),
      // Members
      client.on('member', () => {
        queryClient.invalidateQueries({ queryKey: weldchatKeys.members(channelId) });
        queryClient.invalidateQueries({ queryKey: weldchatKeys.channelDetail(channelId) });
      }),
      // Channel metadata
      client.on('channel:updated', () => {
        queryClient.invalidateQueries({ queryKey: weldchatKeys.channels() });
        queryClient.invalidateQueries({ queryKey: weldchatKeys.channelDetail(channelId) });
      }),
      // Read receipts
      client.on('read:updated', () => {
        queryClient.invalidateQueries({ queryKey: weldchatKeys.readReceipts(channelId) });
      }),
      // Clip transcript updates
      client.on('clip:transcript:updated', (event) => {
        // `transcript` is `unknown` at the realtime-event layer (opaque JSON
        // from the transcription service); the cache updater expects an object.
        // `null` clears it: a run that could not start leaves no transcript.
        if (typeof event.transcript !== 'object') return;
        updateClipTranscriptInCache(
          queryClient,
          channelId,
          event.messageId,
          event.attachmentId,
          (event.transcript ?? undefined) as Record<string, unknown> | undefined,
        );
      }),
      // Call events
      client.on('call', () => {
        queryClient.invalidateQueries({ queryKey: weldchatKeys.activeCall(channelId) });
        queryClient.invalidateQueries({ queryKey: weldchatKeys.messages(channelId) });
      }),
      client.on('call:participant', () => {
        queryClient.invalidateQueries({ queryKey: weldchatKeys.activeCall(channelId) });
      }),
    );

    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [client, channelId, queryClient, onReactionChanged]);
}

/**
 * Hook for user-level chat notifications (mentions, new DMs, unread updates).
 * Uses WorkspaceHub topic subscriptions via the RealtimeProvider.
 */
export function useWeldChatUserEvents() {
  const queryClient = useQueryClient();
  const { user } = useUser();
  const userId = user?.id;

  const handler = useCallback(
    (event: { event: string; data?: { channelId?: string; unreadCount?: number } }) => {
      // Record chats (companies, people, …) have their own lists and header
      // counts; refresh them only for events that can be about one.
      const refreshRecordChats = () => {
        if (affectsRecordChats(queryClient, event.data?.channelId)) {
          queryClient.invalidateQueries({ queryKey: weldchatKeys.recordChats() });
        }
      };
      switch (event.event) {
        case 'channel_new':
          queryClient.invalidateQueries({ queryKey: weldchatKeys.channels() });
          // A record chat the user now follows (they posted, were mentioned or followed it).
          queryClient.invalidateQueries({ queryKey: weldchatKeys.recordChats() });
          break;
        case 'dm_new':
          queryClient.invalidateQueries({ queryKey: weldchatKeys.dms() });
          break;
        case 'mention':
          refreshRecordChats();
          queryClient.invalidateQueries({ queryKey: weldchatKeys.channels() });
          break;
        case 'unread_update':
          refreshRecordChats();
          queryClient.invalidateQueries({ queryKey: weldchatKeys.channels() });
          queryClient.invalidateQueries({ queryKey: weldchatKeys.dms() });
          // Read here or on another device: its Activity items are read too.
          if (event.data?.unreadCount === 0) {
            void queryClient.invalidateQueries({ queryKey: weldchatExtrasKeys.activity() });
          }
          break;
      }
    },
    [queryClient],
  );

  useTopic(userId ? `chat.user.${userId}` : '', handler);
}
