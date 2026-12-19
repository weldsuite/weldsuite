import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/funnels/page';
import '@/lib/breadcrumbs/types';
import { PanelReportSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/funnels/')({
  staticData: { breadcrumb: { labelKey: 'funnels' } },
  component: PageComponent,
  pendingComponent: PanelReportSkeleton,
});
