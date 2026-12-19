import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/groups/page';
import '@/lib/breadcrumbs/types';
import { PanelListSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/groups/')({
  staticData: { breadcrumb: { labelKey: 'panelGroups' } },
  component: PageComponent,
  pendingComponent: PanelListSkeleton,
});
