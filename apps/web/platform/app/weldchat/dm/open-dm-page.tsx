import { useEffect } from 'react';
import { useNavigate, useParams } from '@tanstack/react-router';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useI18n } from '@/lib/i18n/provider';
import { isGoneError } from '@/lib/api/is-gone-error';
import { useQueryClient } from '@tanstack/react-query';
import { useDmByUser, weldchatKeys } from '@/hooks/queries/use-weldchat-queries';
import { ChatPageSkeleton } from '../components/chat-page-skeleton';
import { useMessageDeepLink } from '../lib/message-search';
import { isInvitationPendingError } from '../lib/dm-availability';

/**
 * `/weldchat/dm/<userId>`: the link to a DM by the other person. Finds the
 * conversation (the server makes it on first use) and replaces itself with the
 * conversation's own page, `/weldchat/<channelId>`, keeping `msg`.
 */
export default function OpenDmPage() {
  const { t } = useI18n();
  const { userId } = useParams({ from: '/weldchat/dm/$userId' });
  const { targetMessageId } = useMessageDeepLink();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data, error, refetch } = useDmByUser(userId);
  const invitationPending = isInvitationPendingError(error);
  // Not a DM cached from before the server refused invitees.
  const dm = invitationPending ? undefined : data;
  const channelId = dm?.data?.id;

  useEffect(() => {
    if (!channelId) return;
    // The conversation's page can draw this answer at once; dated in the past, so it still loads its own.
    const pageKey = weldchatKeys.channelDetail(channelId);
    if (!queryClient.getQueryData(pageKey)) queryClient.setQueryData(pageKey, dm, { updatedAt: 1 });
    void navigate({ to: '/weldchat/$channelId', params: { channelId }, search: { msg: targetMessageId }, replace: true });
  }, [channelId, dm, targetMessageId, navigate, queryClient]);

  if (channelId || !error) return <ChatPageSkeleton />;

  if (invitationPending || isGoneError(error))
    return (
      <div className="flex items-center justify-center h-full px-6 text-center text-muted-foreground">
        {invitationPending ? t.weldchat.dm.invitationPending : t.weldchat.dm.conversationNotFound}
      </div>
    );

  return (
    <div className="flex h-full items-center justify-center p-6">
      <ErrorState onRetry={() => void refetch()} />
    </div>
  );
}
