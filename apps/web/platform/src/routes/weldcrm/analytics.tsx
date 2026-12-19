import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcrm/analytics/page';
import { CrmAnalyticsSkeleton } from '@/app/weldcrm/skeletons';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/weldcrm/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
  pendingComponent: CrmAnalyticsSkeleton,
});
