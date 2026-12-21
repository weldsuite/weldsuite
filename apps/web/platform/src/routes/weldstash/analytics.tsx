import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/analytics/page';
import { StashAnalyticsSkeleton } from '@/app/weldstash/skeletons';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/weldstash/analytics')({
  staticData: { breadcrumb: { labelKey: 'analytics' } },
  component: PageComponent,
  pendingComponent: StashAnalyticsSkeleton,
});
