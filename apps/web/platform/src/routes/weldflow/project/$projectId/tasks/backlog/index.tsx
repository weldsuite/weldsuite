import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/tasks/backlog/page';
import { FlowProjectBacklogSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/tasks/backlog/')({
  component: PageComponent,
  pendingComponent: FlowProjectBacklogSkeleton,
});
