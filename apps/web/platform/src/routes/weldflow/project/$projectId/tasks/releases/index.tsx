import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/tasks/releases/page';
import { FlowProjectReleasesSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/tasks/releases/')({
  component: PageComponent,
  pendingComponent: FlowProjectReleasesSkeleton,
});
