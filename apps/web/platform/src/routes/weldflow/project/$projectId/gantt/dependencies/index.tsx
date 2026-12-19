import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/gantt/dependencies/page';
import { FlowGanttDependenciesSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/gantt/dependencies/')({
  component: PageComponent,
  pendingComponent: FlowGanttDependenciesSkeleton,
});
