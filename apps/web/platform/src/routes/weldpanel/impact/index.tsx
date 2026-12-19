import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/impact/page';
import '@/lib/breadcrumbs/types';
import { PanelReportSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/impact/')({
  staticData: { breadcrumb: { labelKey: 'impact' } },
  component: PageComponent,
  pendingComponent: PanelReportSkeleton,
});
