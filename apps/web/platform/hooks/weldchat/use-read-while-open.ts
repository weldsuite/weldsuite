import { useEffect, useRef } from 'react';
import { useAuth } from '@/lib/auth';
import { useTopic } from '@weldsuite/realtime/react';
import { topics } from '@weldsuite/realtime/topics';
import { isActivityInChannel } from '@/app/weldchat/lib/activity-conversation';

/**
 * Calls `markRead` when a WeldChat notification (a mention, a reply, a missed
 * call) arrives for the conversation on screen. The server stores it after it
 * has sent the message, so marking read on the message alone can come too
 * early and leave it unread in Activity. One that arrives while the tab is in
 * the background counts as read once the user is back on it.
 */
export function useReadWhileOpen(channelId: string | null | undefined, markRead: () => void) {
  const { userId } = useAuth();
  const markReadRef = useRef(markRead);
  markReadRef.current = markRead;
  const missedRef = useRef(false);

  useTopic<{ category?: string; actionUrl?: string | null }>(userId ? topics.notification(userId) : '', (event) => {
    if (!channelId || event.event !== 'created' || event.data?.category !== 'weldchat') return;
    if (!isActivityInChannel(event.data, channelId)) return;
    if (document.hidden) missedRef.current = true;
    else markReadRef.current();
  });

  useEffect(() => {
    missedRef.current = false;
    if (!channelId) return;
    const onVisibilityChange = () => {
      if (document.hidden || !missedRef.current) return;
      missedRef.current = false;
      markReadRef.current();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [channelId]);
}
