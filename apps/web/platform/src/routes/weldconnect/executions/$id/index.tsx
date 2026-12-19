import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldconnect/executions/[id]/page';
import { ConnectExecutionDetailSkeleton } from '@/app/weldconnect/skeletons';

export const Route = createFileRoute('/weldconnect/executions/$id/')({
  component: PageComponent,
  pendingComponent: ConnectExecutionDetailSkeleton,
});
