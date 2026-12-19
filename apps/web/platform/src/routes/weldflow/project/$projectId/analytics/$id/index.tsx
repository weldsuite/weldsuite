import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/analytics/[id]/page';
import { FlowProjectReportSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/analytics/$id/')({
  component: PageComponent,
  pendingComponent: FlowProjectReportSkeleton,
});
