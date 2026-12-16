import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTopic } from '@weldsuite/realtime/react';
import { useWeldChatCallOptional } from '@/contexts/weldchat-call-context';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { useUser } from '@/lib/auth';
import { isFeatureAvailable } from '@/lib/edition';
import { ACTIVE_CALLS_KEY, type ActiveCallEntry } from '../lib/active-calls';

/** The conversations with a live call, and the kind of call. */
export type ActiveCallChannels = ReadonlyMap<string, 'voice' | 'video'>;

/**
 * Which conversations have a live call, for the green phone on their row.
 * One batch fetch, kept current by the user's push events, and refetched on
 * focus and every minute: a push missed while the socket was down would
 * otherwise keep an ended call's phone on its row (see `lib/active-calls`).
 */
export function useActiveCallChannels(enabled = true): ActiveCallChannels {
  const { getClient } = useAppApiClient();
  const queryClient = useQueryClient();
  const { user } = useUser();
  const call = useWeldChatCallOptional();

  const { data } = useQuery({
    queryKey: ACTIVE_CALLS_KEY,
    queryFn: async () => {
      const client = await getClient();
      const res = await client.get<{ data: ActiveCallEntry[] }>('/chat-calls/active');
      return res?.data ?? [];
    },
    enabled: enabled && isFeatureAvailable('chat-calls'),
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });

  useTopic<{ channelId: string; callId: string; callType?: 'voice' | 'video' }>(
    enabled && user?.id ? `chat.user.${user.id}` : '',
    (event) => {
      if (event.event !== 'call_started' && event.event !== 'call_ended') return;
      queryClient.setQueryData<ActiveCallEntry[]>(ACTIVE_CALLS_KEY, (prev) => {
        const list = prev ?? [];
        if (event.event === 'call_ended') return list.filter((c) => c.callId !== event.data.callId);
        if (list.some((c) => c.channelId === event.data.channelId)) return list;
        return [
          ...list,
          { channelId: event.data.channelId, callId: event.data.callId, callType: event.data.callType ?? 'voice' },
        ];
      });
    },
  );

  const result = new Map<string, 'voice' | 'video'>();
  for (const entry of data ?? []) result.set(entry.channelId, entry.callType);
  // The call the user is in shows even before the list has it.
  const inCall = call?.status === 'connected' || call?.status === 'connecting';
  if (inCall && call?.channelId && !result.has(call.channelId)) result.set(call.channelId, 'voice');
  return result;
}
