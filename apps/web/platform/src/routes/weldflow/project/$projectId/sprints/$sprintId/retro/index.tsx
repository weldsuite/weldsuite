import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/sprints/[sprintId]/retro/page';
import { FlowSprintRetroSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/sprints/$sprintId/retro/')({
  component: PageComponent,
  pendingComponent: FlowSprintRetroSkeleton,
});
