import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/social/queue/page';
import { SocialQueueSkeleton } from '@/app/social/skeletons';

export const Route = createFileRoute('/social/queue/')({
  component: PageComponent,
  pendingComponent: SocialQueueSkeleton,
});
