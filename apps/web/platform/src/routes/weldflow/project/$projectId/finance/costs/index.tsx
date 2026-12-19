import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/finance/costs/page';
import { FlowFinanceCostsSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/finance/costs/')({
  component: PageComponent,
  pendingComponent: FlowFinanceCostsSkeleton,
});
