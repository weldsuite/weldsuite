import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbound/overview/page';
import '@/lib/breadcrumbs/types';
import { BoundOverviewSkeleton } from '@/app/weldbound/skeletons';

export const Route = createFileRoute('/weldbound/')({
  staticData: { breadcrumb: { labelKey: 'overview' } },
  component: PageComponent,
  pendingComponent: BoundOverviewSkeleton,
});
