import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/performance/page';
import '@/lib/breadcrumbs/types';
import { PanelListSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/performance/')({
  staticData: { breadcrumb: { labelKey: 'performance' } },
  component: PageComponent,
  pendingComponent: PanelListSkeleton,
});
