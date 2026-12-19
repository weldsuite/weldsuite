import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/insights/page';
import '@/lib/breadcrumbs/types';
import { PanelReportSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/insights/')({
  staticData: { breadcrumb: { labelKey: 'insights' } },
  component: PageComponent,
  pendingComponent: PanelReportSkeleton,
});
