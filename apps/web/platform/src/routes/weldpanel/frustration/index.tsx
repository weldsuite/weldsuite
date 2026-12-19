import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/frustration/page';
import { PanelOverviewSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/frustration/')({
  component: PageComponent,
  pendingComponent: PanelOverviewSkeleton,
});
