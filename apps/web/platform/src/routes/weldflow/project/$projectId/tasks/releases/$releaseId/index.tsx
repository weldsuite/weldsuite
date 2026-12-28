import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/tasks/releases/[releaseId]/page';
import { FlowProjectReleaseSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/tasks/releases/$releaseId/')({
  component: PageComponent,
  pendingComponent: FlowProjectReleaseSkeleton,
});
