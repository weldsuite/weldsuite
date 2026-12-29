import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhr/analytics/page';
import { HrAnalyticsSkeleton } from '@/app/weldhr/skeletons';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/weldhr/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
  pendingComponent: HrAnalyticsSkeleton,
});
