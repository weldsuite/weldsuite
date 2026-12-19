import { createFileRoute, Outlet } from '@tanstack/react-router';
import LayoutComponent from '@/app/settings/layout';
import { SettingsChromeSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings')({
  component: () => (
    <LayoutComponent>
      <Outlet />
    </LayoutComponent>
  ),
  pendingComponent: SettingsChromeSkeleton,
});
