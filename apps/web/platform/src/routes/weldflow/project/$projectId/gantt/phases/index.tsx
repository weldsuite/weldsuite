import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/gantt/phases/page';
import { FlowGanttPhasesSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/gantt/phases/')({
  component: PageComponent,
  pendingComponent: FlowGanttPhasesSkeleton,
});
