import { createFileRoute, redirect } from '@tanstack/react-router';
import { FlowProjectListSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/')({
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/weldflow/project/$projectId/tasks', params });
  },
  pendingComponent: FlowProjectListSkeleton,
});
