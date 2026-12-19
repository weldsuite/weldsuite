import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/members/page';
import { FlowProjectMembersSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/members/')({
  component: PageComponent,
  pendingComponent: FlowProjectMembersSkeleton,
});
