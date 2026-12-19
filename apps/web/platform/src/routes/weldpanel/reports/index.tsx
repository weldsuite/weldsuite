import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/reports/page';
import '@/lib/breadcrumbs/types';
import { PanelListSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/reports/')({
  staticData: { breadcrumb: { labelKey: 'reports' } },
  component: PageComponent,
  pendingComponent: PanelListSkeleton,
});
