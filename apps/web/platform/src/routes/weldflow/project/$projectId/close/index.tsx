import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/close/page';
import { FlowCloseSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/close/')({
  component: PageComponent,
  pendingComponent: FlowCloseSkeleton,
});
