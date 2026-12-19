import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/heatmaps/detail/page';
import { PanelRecordingDetailSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/heatmaps/$pageId/')({
  component: PageComponent,
  pendingComponent: PanelRecordingDetailSkeleton,
});
