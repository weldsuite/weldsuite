import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/social/dashboard/page';
import { SocialDashboardSkeleton } from '@/app/social/skeletons';

export const Route = createFileRoute('/social/dashboard/')({
  component: PageComponent,
  pendingComponent: SocialDashboardSkeleton,
});
