/** Marking a visitor as a bot or not one by hand, and taking the mark back, with what to tell the user about it. */

import { toast } from 'sonner';
import { ApiError } from '@weldsuite/api-client';
import { useCan } from '@weldsuite/permissions/react';
import { useSetWeldPanelBotMark } from '@/hooks/queries/use-weldpanel-queries';
import { useI18n } from '@/lib/i18n/provider';

interface MarkOptions {
  /** False for a visitor whose id changes tomorrow, so the mark only holds today. */
  lasting?: boolean;
}

export function useBotMark(projectId: string) {
  const { t } = useI18n();
  const tb = t.weldpanel.observe.bots;
  const canMark = useCan('panel_projects:manage');
  const { mutateAsync, isPending } = useSetWeldPanelBotMark(projectId);

  /** Whether it worked. */
  async function mark(visitorId: string, next: 'bot' | 'not_bot' | null, { lasting = true }: MarkOptions = {}): Promise<boolean> {
    try {
      await mutateAsync({ visitorId, mark: next });
    } catch (error) {
      // The one request the API refuses as such: there is no room for another mark.
      toast.error(error instanceof ApiError && error.status === 400 ? tb.marksFull : tb.markFailed);
      return false;
    }
    if (next === null) toast.success(tb.markRemoved);
    else if (next === 'bot') toast.success(tb.markedBot);
    else toast.success(lasting ? tb.markedNotBot : tb.markedNotBotToday);
    return true;
  }

  return { canMark, mark, isPending };
}
