import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/table/page';
import { FlowProjectListSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/table/')({
  component: PageComponent,
  pendingComponent: FlowProjectListSkeleton,
});
