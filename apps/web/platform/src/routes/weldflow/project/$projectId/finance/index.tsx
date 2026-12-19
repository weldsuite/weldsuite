import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/finance/page';
import { FlowFinanceOverviewSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/finance/')({
  component: PageComponent,
  pendingComponent: FlowFinanceOverviewSkeleton,
});
