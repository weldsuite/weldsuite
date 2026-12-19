import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/raid/assumptions/page';
import { FlowRaidRegisterSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/raid/assumptions/')({
  component: PageComponent,
  pendingComponent: FlowRaidRegisterSkeleton,
});
