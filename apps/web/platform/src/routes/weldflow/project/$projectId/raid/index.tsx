import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/raid/page';
import { FlowRaidRisksSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/raid/')({
  component: PageComponent,
  pendingComponent: FlowRaidRisksSkeleton,
});
