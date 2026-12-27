import { toast } from 'sonner';
import { useSetMailFollowUp } from '@/hooks/queries/use-mail-queries';
import { useI18n } from '@/lib/i18n/provider';
import { followUpAt } from './follow-up';

/**
 * Sets the reminder asked for in compose once its mail is out (or scheduled).
 * The mail is sent either way: a reminder that could not be set only says so.
 */
export function useFollowUpAfterSend() {
  const { t } = useI18n();
  const { mutateAsync } = useSetMailFollowUp();
  return async (messageId: string | undefined, days: number | null, sentAt: Date | null = null): Promise<void> => {
    if (days === null) return;
    try {
      if (!messageId) throw new Error('the send returned no message');
      await mutateAsync({ messageId, remindAt: followUpAt(days, sentAt).toISOString() });
    } catch {
      toast.error(t.mail.followUp.setFailed);
    }
  };
}
