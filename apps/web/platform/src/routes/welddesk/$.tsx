import { createFileRoute, redirect } from '@tanstack/react-router';
import { DeskInboxSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/$')({
  beforeLoad: () => {
    throw redirect({ to: '/welddesk/inbox' });
  },
  pendingComponent: DeskInboxSkeleton,
});
