import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldads/analytics/page';
import { AdsAnalyticsSkeleton } from '@/app/weldads/skeletons';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/weldads/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
  pendingComponent: AdsAnalyticsSkeleton,
});
