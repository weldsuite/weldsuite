import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/analytics/[id]/page';
import { FlowAnalyticsReportSkeleton } from '@/app/weldflow/skeletons';

export const Route = createFileRoute('/weldflow/analytics/$id/')({
  component: PageComponent,
  pendingComponent: FlowAnalyticsReportSkeleton,
});
