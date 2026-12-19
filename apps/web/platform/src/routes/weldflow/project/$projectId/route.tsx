import { createFileRoute, Outlet } from '@tanstack/react-router';
import LayoutComponent from '@/app/weldflow/project/[projectId]/layout';
import { FlowProjectLayoutSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId')({
  component: () => <LayoutComponent><Outlet /></LayoutComponent>,
  pendingComponent: FlowProjectLayoutSkeleton,
});
