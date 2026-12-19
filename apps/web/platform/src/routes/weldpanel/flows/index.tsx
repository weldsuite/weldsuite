import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/flows/page';
import '@/lib/breadcrumbs/types';
import { PanelReportSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/flows/')({
  staticData: { breadcrumb: { labelKey: 'flows' } },
  component: PageComponent,
  pendingComponent: PanelReportSkeleton,
});
