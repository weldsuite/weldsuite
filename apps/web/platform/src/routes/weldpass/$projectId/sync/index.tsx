import { createFileRoute, redirect } from '@tanstack/react-router';
import { PassProjectSyncSkeleton } from '@/app/weldpass/skeletons';

// Old project URL (see ../index.tsx).
export const Route = createFileRoute('/weldpass/$projectId/sync/')({
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/weldpass/projects/$projectId/sync', params, replace: true });
  },
  pendingComponent: PassProjectSyncSkeleton,
});
