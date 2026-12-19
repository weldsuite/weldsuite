import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldconnect/workflows/[id]/edit/page';
import { ConnectWorkflowEditorSkeleton } from '@/app/weldconnect/skeletons';

export const Route = createFileRoute('/weldconnect/workflows/$id/edit/')({
  component: PageComponent,
  pendingComponent: ConnectWorkflowEditorSkeleton,
});
