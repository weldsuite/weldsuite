import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/metric-trees/page';
import '@/lib/breadcrumbs/types';
import { PanelListSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/metric-trees/')({
  staticData: { breadcrumb: { labelKey: 'metricTrees' } },
  component: PageComponent,
  pendingComponent: PanelListSkeleton,
});
