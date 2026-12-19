import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/reports/balance-sheet/page';
import { ReportStatementSkeleton } from '@/app/weldbooks/reports/skeletons';

export const Route = createFileRoute('/weldbooks/reports/balance-sheet/')({
  component: PageComponent,
  pendingComponent: ReportStatementSkeleton,
});
