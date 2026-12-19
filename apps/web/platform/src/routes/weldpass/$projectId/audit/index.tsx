import { createFileRoute, redirect } from '@tanstack/react-router';
import { PassProjectAuditSkeleton } from '@/app/weldpass/skeletons';

// Old project URL (see ../index.tsx).
export const Route = createFileRoute('/weldpass/$projectId/audit/')({
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/weldpass/projects/$projectId/audit', params, replace: true });
  },
  pendingComponent: PassProjectAuditSkeleton,
});
