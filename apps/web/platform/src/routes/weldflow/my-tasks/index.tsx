import { createFileRoute, redirect } from '@tanstack/react-router';
import { FlowMyTasksSkeleton } from '@/app/weldflow/skeletons';

export const Route = createFileRoute('/weldflow/my-tasks/')({
  beforeLoad: () => {
    throw redirect({ to: '/weldflow' });
  },
  pendingComponent: FlowMyTasksSkeleton,
});
