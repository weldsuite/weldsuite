import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/analytics/overview/page';
import { DeskReportSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/reports/')({
  component: PageComponent,
  pendingComponent: DeskReportSkeleton,
});
