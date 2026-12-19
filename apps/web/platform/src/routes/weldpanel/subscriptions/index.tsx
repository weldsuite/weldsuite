import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/subscriptions/page';
import { PanelListSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/subscriptions/')({
  component: PageComponent,
  pendingComponent: PanelListSkeleton,
});
