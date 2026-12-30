import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldinsights/page';
import { InsightReportsSkeleton } from '@/app/weldinsights/skeletons';

export const Route = createFileRoute('/weldinsights/')({
  component: PageComponent,
  pendingComponent: InsightReportsSkeleton,
});
