import { createFileRoute, redirect } from '@tanstack/react-router';
import { DeskWidgetListSkeleton } from '@/app/settings/apps/welddesk/skeletons';

// WeldDesk's settings open on their first page, Chat widget. The column beside
// every page (app/settings/apps/welddesk/layout.tsx) lists the others.
export const Route = createFileRoute('/settings/apps/welddesk/')({
  beforeLoad: () => {
    throw redirect({ to: '/settings/apps/welddesk/chat-widget', replace: true });
  },
  pendingComponent: DeskWidgetListSkeleton,
});
