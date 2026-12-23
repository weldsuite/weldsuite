import { useEffect } from 'react';
import { useMarkThreadAsRead } from '@/hooks/queries/use-weldchat-queries';
import { useReadWhileOpen } from './use-read-while-open';

/**
 * Marks a thread's replies read in Activity when the thread opens, and as they
 * arrive while it is open. Opening the channel leaves them unread: it doesn't
 * show them. No channel or message: nothing is marked.
 */
export function useMarkThreadRead(channelId: string | null | undefined, messageId: string | null | undefined) {
  const { mutate: markThreadAsRead } = useMarkThreadAsRead();
  const open = channelId && messageId ? { channelId, messageId } : null;

  useEffect(() => {
    if (channelId && messageId) markThreadAsRead({ channelId, messageId });
  }, [channelId, messageId, markThreadAsRead]);

  useReadWhileOpen(open?.channelId, () => {
    if (open) markThreadAsRead(open);
  });
}
