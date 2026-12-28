import { createFileRoute, Outlet } from '@tanstack/react-router';
import LayoutComponent from '@/app/weldobjects/layout';

export const Route = createFileRoute('/objects')({
  component: () => (
    <LayoutComponent>
      <Outlet />
    </LayoutComponent>
  ),
});
