import { createFileRoute, Outlet } from '@tanstack/react-router';
import LayoutComponent from '@/app/weldflow/project/[projectId]/gantt/layout';
import { FlowGanttLayoutSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/gantt')({
  component: () => <LayoutComponent><Outlet /></LayoutComponent>,
  pendingComponent: FlowGanttLayoutSkeleton,
});
