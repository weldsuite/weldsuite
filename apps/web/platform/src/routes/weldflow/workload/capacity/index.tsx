import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/workload/capacity/page';
import { FlowCapacitySkeleton } from '@/app/weldflow/skeletons';

export const Route = createFileRoute('/weldflow/workload/capacity/')({
  component: PageComponent,
  pendingComponent: FlowCapacitySkeleton,
});
