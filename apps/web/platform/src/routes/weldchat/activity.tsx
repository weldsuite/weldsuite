import { createFileRoute } from '@tanstack/react-router';
import ActivityPage from '@/app/weldchat/activity/page';
import { ChatActivitySkeleton } from '@/app/weldchat/skeletons';

export const Route = createFileRoute('/weldchat/activity')({
  component: ActivityPage,
  pendingComponent: ChatActivitySkeleton,
});
