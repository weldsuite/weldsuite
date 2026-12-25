import { createFileRoute, Outlet } from '@tanstack/react-router';
import '@/lib/breadcrumbs/types';
import LayoutComponent from '@/app/weldphotos/layout';

export const Route = createFileRoute('/weldphotos')({
  staticData: { breadcrumb: { label: 'WeldPhotos' } },
  component: () => (
    <LayoutComponent>
      <Outlet />
    </LayoutComponent>
  ),
});
