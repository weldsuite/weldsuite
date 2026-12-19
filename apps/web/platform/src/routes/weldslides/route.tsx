import { createFileRoute, Outlet } from '@tanstack/react-router';
import '@/lib/breadcrumbs/types';
import LayoutComponent from '@/app/weldslides/layout';

export const Route = createFileRoute('/weldslides')({
  staticData: { breadcrumb: { label: 'WeldSlides' } },
  component: () => (
    <LayoutComponent>
      <Outlet />
    </LayoutComponent>
  ),
});
