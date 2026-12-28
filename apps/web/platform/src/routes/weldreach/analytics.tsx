import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldreach/analytics/page';
import { ReachAnalyticsSkeleton } from '@/app/weldreach/skeletons';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/weldreach/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
  pendingComponent: ReachAnalyticsSkeleton,
});
