import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/sprints/[sprintId]/page';
import { FlowProjectBoardSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/sprints/$sprintId/')({
  component: PageComponent,
  pendingComponent: FlowProjectBoardSkeleton,
});
