import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/governance/decisions/page';
import { FlowGovernanceListSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/governance/decisions/')({
  component: PageComponent,
  pendingComponent: FlowGovernanceListSkeleton,
});
