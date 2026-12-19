import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/analytics/schedules/page';
import { DeskReportSchedulesSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/reports/schedules')({
  component: PageComponent,
  pendingComponent: DeskReportSchedulesSkeleton,
});
