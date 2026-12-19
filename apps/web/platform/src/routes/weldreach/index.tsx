import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldreach/page';
import '@/lib/breadcrumbs/types';
import { ReachOverviewSkeleton } from '@/app/weldreach/skeletons';

export const Route = createFileRoute('/weldreach/')({
  staticData: { breadcrumb: { labelKey: 'overview' } },
  component: PageComponent,
  pendingComponent: ReachOverviewSkeleton,
});
