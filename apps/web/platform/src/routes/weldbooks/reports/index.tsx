import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/reports/page';
import { ReportsIndexSkeleton } from '@/app/weldbooks/reports/skeletons';

export const Route = createFileRoute('/weldbooks/reports/')({
  component: PageComponent,
  pendingComponent: ReportsIndexSkeleton,
});
