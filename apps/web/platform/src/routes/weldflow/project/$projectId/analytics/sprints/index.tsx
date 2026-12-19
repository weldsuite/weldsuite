import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/analytics/sprints/page';
import { FlowProjectSprintAnalyticsSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/analytics/sprints/')({
  component: PageComponent,
  pendingComponent: FlowProjectSprintAnalyticsSkeleton,
});
