import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/timesheet/page';
import { FlowProjectTimesheetSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/timesheet/')({
  component: PageComponent,
  pendingComponent: FlowProjectTimesheetSkeleton,
});
