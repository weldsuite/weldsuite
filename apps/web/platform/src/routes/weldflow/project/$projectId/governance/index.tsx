import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/governance/page';
import { FlowGovernanceStatusSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/governance/')({
  component: PageComponent,
  pendingComponent: FlowGovernanceStatusSkeleton,
});
