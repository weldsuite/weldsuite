import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/finance/forecast/page';
import { FlowFinanceForecastSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/finance/forecast/')({
  component: PageComponent,
  pendingComponent: FlowFinanceForecastSkeleton,
});
