import { createFileRoute, Outlet } from '@tanstack/react-router';
import LayoutComponent from '@/app/appstore/layout';

export const Route = createFileRoute('/appstore')({
  // Its pages and their skeletons draw the header bar themselves.
  staticData: { breadcrumb: { hideAll: true } },
  component: () => (
    <LayoutComponent>
      <Outlet />
    </LayoutComponent>
  ),
});
