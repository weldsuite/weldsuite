import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/workload/page';
import { FlowWorkloadSkeleton } from '@/app/weldflow/skeletons';

export const Route = createFileRoute('/weldflow/workload/')({
  component: PageComponent,
  pendingComponent: FlowWorkloadSkeleton,
});
