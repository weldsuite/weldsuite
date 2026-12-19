import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/live/page';
import { PanelLiveSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/live/')({
  component: PageComponent,
  pendingComponent: PanelLiveSkeleton,
});
