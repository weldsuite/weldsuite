import { createFileRoute, Outlet } from '@tanstack/react-router';
import LayoutComponent from '@/app/weldflow/project/[projectId]/sprints/[sprintId]/layout';
import { FlowSprintLayoutSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/sprints/$sprintId')({
  component: () => <LayoutComponent><Outlet /></LayoutComponent>,
  pendingComponent: FlowSprintLayoutSkeleton,
});
