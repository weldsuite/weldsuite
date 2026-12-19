import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldchat/thread/page';
import { ChatConversationSkeleton } from '@/app/weldchat/skeletons';

export const Route = createFileRoute('/weldchat/$channelId/thread/$messageId')({
  component: PageComponent,
  pendingComponent: ChatConversationSkeleton,
});
