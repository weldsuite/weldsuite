import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldchat/channel/page';
import { validateMessageSearch } from '@/app/weldchat/lib/message-search';
import { ChatConversationSkeleton } from '@/app/weldchat/skeletons';

export const Route = createFileRoute('/weldchat/$channelId/')({
  validateSearch: validateMessageSearch,
  component: PageComponent,
  pendingComponent: ChatConversationSkeleton,
});
