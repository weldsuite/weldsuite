import { createFileRoute, Outlet } from '@tanstack/react-router';
import LayoutComponent from '@/app/weldchat/layout';
import { ChatModuleSkeleton } from '@/app/weldchat/skeletons';

export const Route = createFileRoute('/weldchat')({
  component: () => <LayoutComponent><Outlet /></LayoutComponent>,
  pendingComponent: ChatModuleSkeleton,
});
