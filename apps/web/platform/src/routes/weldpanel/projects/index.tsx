import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/projects/page';
import { PanelListSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/projects/')({
  component: PageComponent,
  pendingComponent: PanelListSkeleton,
});
