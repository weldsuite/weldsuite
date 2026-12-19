import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/messages/page';
import { FlowProjectMessagesSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/messages/')({
  component: PageComponent,
  pendingComponent: FlowProjectMessagesSkeleton,
});
