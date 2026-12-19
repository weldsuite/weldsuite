import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/reports/trial-balance/page';
import { ReportStatementSkeleton } from '@/app/weldbooks/reports/skeletons';

export const Route = createFileRoute('/weldbooks/reports/trial-balance/')({
  component: PageComponent,
  pendingComponent: ReportStatementSkeleton,
});
