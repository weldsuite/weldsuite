import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/raid/issues/page';
import { FlowRaidRegisterSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/raid/issues/')({
  component: PageComponent,
  pendingComponent: FlowRaidRegisterSkeleton,
});
