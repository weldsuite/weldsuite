import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/dashboards/page';
import '@/lib/breadcrumbs/types';
import { PanelListSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/dashboards/')({
  staticData: { breadcrumb: { labelKey: 'dashboards' } },
  component: PageComponent,
  pendingComponent: PanelListSkeleton,
});
