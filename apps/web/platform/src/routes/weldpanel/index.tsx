import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/page';
import { PanelOverviewSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/')({
  component: PageComponent,
  pendingComponent: PanelOverviewSkeleton,
});
