import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/social/page';
import { SocialDashboardSkeleton } from '@/app/social/skeletons';

export const Route = createFileRoute('/social/')({
  component: PageComponent,
  pendingComponent: SocialDashboardSkeleton,
});
