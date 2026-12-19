import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/sprints/[sprintId]/report/page';
import { FlowSprintReportSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/sprints/$sprintId/report/')({
  component: PageComponent,
  pendingComponent: FlowSprintReportSkeleton,
});
