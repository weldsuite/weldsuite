import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldchat/bookmarks/page';
import { ChatMessageListSkeleton } from '@/app/weldchat/skeletons';

export const Route = createFileRoute('/weldchat/bookmarks/')({
  component: PageComponent,
  pendingComponent: ChatMessageListSkeleton,
});
