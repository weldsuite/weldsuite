import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/lifecycle/page';
import '@/lib/breadcrumbs/types';
import { PanelReportSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/lifecycle/')({
  staticData: { breadcrumb: { labelKey: 'lifecycle' } },
  component: PageComponent,
  pendingComponent: PanelReportSkeleton,
});
