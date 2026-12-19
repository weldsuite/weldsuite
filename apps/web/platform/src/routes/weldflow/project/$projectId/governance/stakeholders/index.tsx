import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/governance/stakeholders/page';
import { FlowGovernanceStakeholdersSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/governance/stakeholders/')({
  component: PageComponent,
  pendingComponent: FlowGovernanceStakeholdersSkeleton,
});
