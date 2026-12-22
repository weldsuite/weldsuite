import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useI18n } from '@/lib/i18n/provider';
import { useUpdateThreadLabels } from '@/hooks/queries/use-mail-queries';
import { mailApi } from '../lib/api-client';

interface MuteTarget {
  accountId: string;
  messageId: string;
  /** Absent on a message that stands on its own. */
  threadId?: string | null;
  /** Whether the server says the conversation is muted. */
  serverMuted: boolean;
}

/**
 * Mutes and unmutes a conversation: the `muted` label on the whole thread. The
 * server moves it out of the inbox and keeps its replies there.
 */
export function useMuteToggle({ accountId, messageId, threadId, serverMuted }: MuteTarget) {
  const { t } = useI18n();
  const threadLabels = useUpdateThreadLabels();
  const [override, setOverride] = useState<boolean | null>(null);
  useEffect(() => setOverride(null), [messageId, serverMuted]);
  const isMuted = override ?? serverMuted;

  const toggleMute = () => {
    const next = !isMuted;
    setOverride(next);
    const onError = () => {
      setOverride(null);
      toast.error(t.mail.messageList.failedToMute);
    };
    const onSuccess = () => {
      toast.success(next ? t.mail.messageList.conversationMuted : t.mail.messageList.conversationUnmuted);
      window.dispatchEvent(new Event('mail:refresh'));
    };
    if (threadId) {
      threadLabels.mutate(
        { accountId, threadId, labelName: 'muted', action: next ? 'add' : 'remove' },
        { onSuccess, onError },
      );
      return;
    }
    const change = next ? mailApi.messages.addLabel : mailApi.messages.removeLabel;
    void change(accountId, messageId, 'muted')
      .then((result) => (result.success ? onSuccess() : onError()))
      .catch(onError);
  };

  return { isMuted, toggleMute, menuLabel: isMuted ? t.mail.messageList.unmute : t.mail.messageList.mute };
}
