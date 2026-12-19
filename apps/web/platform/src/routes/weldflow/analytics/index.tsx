import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/analytics/page';
import { FlowAnalyticsListSkeleton } from '@/app/weldflow/skeletons';

export const Route = createFileRoute('/weldflow/analytics/')({
  component: PageComponent,
  pendingComponent: FlowAnalyticsListSkeleton,
});
