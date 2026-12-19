import { createFileRoute, Outlet } from '@tanstack/react-router';
import LayoutComponent from '@/app/weldflow/project/[projectId]/raid/layout';
import { FlowRaidLayoutSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/raid')({
  component: () => <LayoutComponent><Outlet /></LayoutComponent>,
  pendingComponent: FlowRaidLayoutSkeleton,
});
