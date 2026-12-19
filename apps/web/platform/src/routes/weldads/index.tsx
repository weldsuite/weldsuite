import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldads/page';
import { AdsOverviewSkeleton } from '@/app/weldads/skeletons';

export const Route = createFileRoute('/weldads/')({
  staticData: { breadcrumb: { labelKey: 'overview' } },
  component: PageComponent,
  pendingComponent: AdsOverviewSkeleton,
});
