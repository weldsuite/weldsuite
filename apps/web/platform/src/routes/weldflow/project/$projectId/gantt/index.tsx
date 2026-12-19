import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/gantt/page';
import { FlowProjectGanttSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/gantt/')({
  component: PageComponent,
  pendingComponent: FlowProjectGanttSkeleton,
});
