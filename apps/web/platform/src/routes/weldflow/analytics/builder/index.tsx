import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/analytics/builder/page';
import { FlowAnalyticsBuilderSkeleton } from '@/app/weldflow/skeletons';

export const Route = createFileRoute('/weldflow/analytics/builder/')({
  component: PageComponent,
  pendingComponent: FlowAnalyticsBuilderSkeleton,
});
