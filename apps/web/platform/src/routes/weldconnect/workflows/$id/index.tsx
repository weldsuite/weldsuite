import { createFileRoute, redirect } from '@tanstack/react-router';
import { ConnectWorkflowEditorSkeleton } from '@/app/weldconnect/skeletons';

export const Route = createFileRoute('/weldconnect/workflows/$id/')({
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/weldconnect/workflows/$id/edit', params });
  },
  pendingComponent: ConnectWorkflowEditorSkeleton,
});
