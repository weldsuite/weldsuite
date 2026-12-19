import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/reports/profit-loss/page';
import { ReportStatementSkeleton } from '@/app/weldbooks/reports/skeletons';

export const Route = createFileRoute('/weldbooks/reports/profit-loss/')({
  component: PageComponent,
  pendingComponent: ReportStatementSkeleton,
});
