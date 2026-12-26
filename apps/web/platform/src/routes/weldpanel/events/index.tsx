import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/events/page';
import { PanelEventsSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/events/')({
  component: PageComponent,
  pendingComponent: PanelEventsSkeleton,
});
