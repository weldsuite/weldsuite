import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/heatmaps/page';
import { PanelListSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/heatmaps/')({
  component: PageComponent,
  pendingComponent: PanelListSkeleton,
});
