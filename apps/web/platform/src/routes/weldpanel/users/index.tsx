import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/users/page';
import { PanelListSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/users/')({
  component: PageComponent,
  pendingComponent: PanelListSkeleton,
});
