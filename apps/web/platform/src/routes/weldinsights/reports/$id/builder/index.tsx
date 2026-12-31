import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldinsights/builder/page';
import { InsightBuilderSkeleton } from '@/app/weldinsights/skeletons';

export const Route = createFileRoute('/weldinsights/reports/$id/builder/')({
  component: PageComponent,
  pendingComponent: InsightBuilderSkeleton,
});
