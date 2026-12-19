import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/workload/page';
import { FlowProjectGanttSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/workload/')({
  component: PageComponent,
  pendingComponent: FlowProjectGanttSkeleton,
});
