import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldinsights/overview/page';
import { InsightsOverviewSkeleton } from '@/app/weldinsights/skeletons';

export const Route = createFileRoute('/weldinsights/overview/')({
  component: PageComponent,
  pendingComponent: InsightsOverviewSkeleton,
});
