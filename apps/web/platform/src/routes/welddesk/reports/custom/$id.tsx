import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/analytics/[id]/page';
import { DeskCustomReportSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/reports/custom/$id')({
  component: PageComponent,
  pendingComponent: DeskCustomReportSkeleton,
});
