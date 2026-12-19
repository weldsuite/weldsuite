import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/chat-widget/page';
import { DeskWidgetListSkeleton } from '@/app/settings/apps/welddesk/skeletons';

export const Route = createFileRoute('/settings/apps/welddesk/chat-widget/')({
  component: PageComponent,
  pendingComponent: DeskWidgetListSkeleton,
});
