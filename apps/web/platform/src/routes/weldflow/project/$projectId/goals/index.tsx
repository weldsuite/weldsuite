import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/goals/page';
import { FlowProjectGoalsSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/goals/')({
  component: PageComponent,
  pendingComponent: FlowProjectGoalsSkeleton,
});
