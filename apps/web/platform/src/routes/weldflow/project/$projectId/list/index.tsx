import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/list/page';
import { FlowProjectListSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/list/')({
  component: PageComponent,
  pendingComponent: FlowProjectListSkeleton,
});
