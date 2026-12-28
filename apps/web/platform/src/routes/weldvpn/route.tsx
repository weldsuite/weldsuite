import { createFileRoute, Outlet } from '@tanstack/react-router';
import '@/lib/breadcrumbs/types';
import LayoutComponent from '@/app/weldvpn/layout';

export const Route = createFileRoute('/weldvpn')({
  staticData: { breadcrumb: { label: 'WeldVPN' } },
  component: () => (
    <LayoutComponent>
      <Outlet />
    </LayoutComponent>
  ),
});
