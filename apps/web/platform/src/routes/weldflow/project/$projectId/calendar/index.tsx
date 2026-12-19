import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldflow/project/[projectId]/calendar/page';
import { FlowProjectCalendarSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/calendar/')({
  component: PageComponent,
  pendingComponent: FlowProjectCalendarSkeleton,
});
