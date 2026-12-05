import { createFileRoute, Outlet } from '@tanstack/react-router';
import '@/lib/breadcrumbs/types';
import LayoutComponent from '@/app/weldslides/layout';
import { WeldSlidesPendingSkeleton } from '@/app/weldslides/deck/deck-skeleton';

export const Route = createFileRoute('/weldslides')({
  staticData: { breadcrumb: { label: 'WeldSlides' } },
  component: () => (
    <LayoutComponent>
      <Outlet />
    </LayoutComponent>
  ),
  // Loads first on a page load: a deck's URL shows a deck-shaped skeleton, not the dashboard one.
  pendingComponent: WeldSlidesPendingSkeleton,
});
