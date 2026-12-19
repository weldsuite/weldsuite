import { createFileRoute, redirect } from '@tanstack/react-router';
import { FlowProjectGanttSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

// The project timeline is the Gantt view.
export const Route = createFileRoute('/weldflow/project/$projectId/timeline/')({
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/weldflow/project/$projectId/gantt', params });
  },
  pendingComponent: FlowProjectGanttSkeleton,
});
