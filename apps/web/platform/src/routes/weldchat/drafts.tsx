import { createFileRoute } from '@tanstack/react-router';
import DraftsPage from '@/app/weldchat/drafts/page';
import { ChatMessageListSkeleton } from '@/app/weldchat/skeletons';

export const Route = createFileRoute('/weldchat/drafts')({
  component: DraftsPage,
  pendingComponent: ChatMessageListSkeleton,
});
