import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldinsights/reports/page';
import { InsightReportSkeleton } from '@/app/weldinsights/skeletons';

export const Route = createFileRoute('/weldinsights/reports/$id/')({
  component: PageComponent,
  pendingComponent: InsightReportSkeleton,
});
