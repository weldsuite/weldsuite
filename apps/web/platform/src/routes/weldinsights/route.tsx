import { createFileRoute, Outlet } from '@tanstack/react-router';
import '@/lib/breadcrumbs/types';
import LayoutComponent from '@/app/weldinsights/layout';

export const Route = createFileRoute('/weldinsights')({
  staticData: { breadcrumb: { label: 'WeldInsights' } },
  component: () => (
    <LayoutComponent>
      <Outlet />
    </LayoutComponent>
  ),
});
