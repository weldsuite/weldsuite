import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldhr/page';
import '@/lib/breadcrumbs/types';
import { HrDashboardSkeleton } from '@/app/weldhr/skeletons';

export const Route = createFileRoute('/weldhr/')({
  staticData: { breadcrumb: { labelKey: 'dashboard' } },
  component: PageComponent,
  pendingComponent: HrDashboardSkeleton,
});
