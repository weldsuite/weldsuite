import { createFileRoute, Outlet } from '@tanstack/react-router';
import LayoutComponent from '@/app/settings/apps/welddesk/layout';

// Unauthenticated mirror of /settings/apps/welddesk for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/settings/apps/welddesk')({
  component: () => (
    <LayoutComponent>
      <Outlet />
    </LayoutComponent>
  ),
});
