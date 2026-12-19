import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/dashboards/detail/page';
import '@/lib/breadcrumbs/types';
import { PanelDashboardDetailSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/dashboards/$dashboardId/')({
  staticData: { breadcrumb: { labelKey: 'dashboards', href: '/weldpanel/dashboards' } },
  component: PageComponent,
  pendingComponent: PanelDashboardDetailSkeleton,
});
