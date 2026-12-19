import { createFileRoute, Outlet } from '@tanstack/react-router';
import LayoutComponent from '@/app/weldflow/project/[projectId]/scope/layout';
import { FlowScopeLayoutSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';

export const Route = createFileRoute('/weldflow/project/$projectId/scope')({
  component: () => <LayoutComponent><Outlet /></LayoutComponent>,
  pendingComponent: FlowScopeLayoutSkeleton,
});
