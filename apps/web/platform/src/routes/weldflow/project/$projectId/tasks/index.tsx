import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/tasks/page';
import { FlowProjectListSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/tasks/')({
  component: PageComponent,
  pendingComponent: FlowProjectListSkeleton,
});
