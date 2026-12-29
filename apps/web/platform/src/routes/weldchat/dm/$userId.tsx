import { createFileRoute, redirect } from '@tanstack/react-router';
import PageComponent from '@/app/weldchat/dm/open-dm-page';
import { isChannelId } from '@/app/weldchat/lib/route-segments';
import { validateMessageSearch } from '@/app/weldchat/lib/message-search';
import { ChatConversationSkeleton } from '@/app/weldchat/skeletons';

// Links to a DM by the other person, or (from notifications) by the DM's own
// id. Every conversation is shown at `/weldchat/$channelId`; this hands over.
export const Route = createFileRoute('/weldchat/dm/$userId')({
  validateSearch: validateMessageSearch,
  beforeLoad: ({ params, search }) => {
    if (isChannelId(params.userId)) {
      throw redirect({ to: '/weldchat/$channelId', params: { channelId: params.userId }, search, replace: true });
    }
  },
  component: PageComponent,
  pendingComponent: ChatConversationSkeleton,
});
