import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/whiteboard/page';
import { FlowProjectListSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/whiteboard/')({
  component: PageComponent,
  pendingComponent: FlowProjectListSkeleton,
});
