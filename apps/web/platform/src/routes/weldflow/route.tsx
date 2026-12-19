import { createFileRoute, Outlet } from '@tanstack/react-router';
import LayoutComponent from '@/app/weldflow/layout';
import { FlowModuleSkeleton } from '@/app/weldflow/skeletons';

export const Route = createFileRoute('/weldflow')({
  component: () => <LayoutComponent><Outlet /></LayoutComponent>,
  pendingComponent: FlowModuleSkeleton,
});
