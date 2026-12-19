import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/pipeline/page';
import { FlowProjectBoardSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/pipeline/')({
  component: PageComponent,
  pendingComponent: FlowProjectBoardSkeleton,
});
