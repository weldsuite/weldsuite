import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/social/analytics/page';
import { SocialAnalyticsSkeleton } from '@/app/social/skeletons';

export const Route = createFileRoute('/social/analytics/')({
  component: PageComponent,
  pendingComponent: SocialAnalyticsSkeleton,
});
