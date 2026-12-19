import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/analytics/page';
import { DeskCustomReportsSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/reports/custom/')({
  component: PageComponent,
  pendingComponent: DeskCustomReportsSkeleton,
});
