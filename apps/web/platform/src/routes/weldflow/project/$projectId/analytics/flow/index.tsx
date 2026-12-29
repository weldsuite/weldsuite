import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/analytics/flow/page';
import { FlowProjectFlowReportSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/analytics/flow/')({
  component: PageComponent,
  pendingComponent: FlowProjectFlowReportSkeleton,
});
