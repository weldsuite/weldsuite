import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/analytics/builder/page';
import { FlowProjectBuilderSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/analytics/builder/')({
  component: PageComponent,
  pendingComponent: FlowProjectBuilderSkeleton,
});
