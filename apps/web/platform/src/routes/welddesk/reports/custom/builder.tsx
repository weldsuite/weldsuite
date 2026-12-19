import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddesk/analytics/builder/page';
import { DeskReportBuilderSkeleton } from '@/app/welddesk/skeletons';

export const Route = createFileRoute('/welddesk/reports/custom/builder')({
  component: PageComponent,
  pendingComponent: DeskReportBuilderSkeleton,
});
