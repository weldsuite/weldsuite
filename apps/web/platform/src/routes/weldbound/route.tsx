import { createFileRoute, Outlet } from '@tanstack/react-router';
import LayoutComponent from '@/app/weldbound/layout';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/weldbound')({
  staticData: { breadcrumb: { label: 'WeldBound' } },
  component: () => (
    <LayoutComponent>
      <Outlet />
    </LayoutComponent>
  ),
});
