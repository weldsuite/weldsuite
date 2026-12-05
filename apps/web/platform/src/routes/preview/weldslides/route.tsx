import { createFileRoute, Outlet } from '@tanstack/react-router';
import { PreviewWeldSlidesShell } from '@/app/preview/weldslides/preview-weldslides-shell';
import { WeldSlidesPendingSkeleton } from '@/app/weldslides/deck/deck-skeleton';

// Unauthenticated mirror of /weldslides for support videos (see PreviewModeProvider).
export const Route = createFileRoute('/preview/weldslides')({
  component: () => <PreviewWeldSlidesShell><Outlet /></PreviewWeldSlidesShell>,
  // As in /weldslides: a deck's URL shows a deck-shaped skeleton, not the dashboard one.
  pendingComponent: WeldSlidesPendingSkeleton,
});
