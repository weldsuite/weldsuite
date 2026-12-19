import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/signal/page';
import '@/lib/breadcrumbs/types';
import { PanelReportSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/signal/')({
  staticData: { breadcrumb: { labelKey: 'signal' } },
  component: PageComponent,
  pendingComponent: PanelReportSkeleton,
});
