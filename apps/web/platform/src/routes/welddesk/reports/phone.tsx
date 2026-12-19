import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/analytics/phone/page';
import { DeskReportSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/reports/phone')({
  component: PageComponent,
  pendingComponent: DeskReportSkeleton,
});
