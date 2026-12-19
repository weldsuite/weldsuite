import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/reports/tax-worksheet/page';
import { ReportStatementSkeleton } from '@/app/weldbooks/reports/skeletons';

export const Route = createFileRoute('/weldbooks/reports/tax-worksheet/')({
  component: PageComponent,
  pendingComponent: ReportStatementSkeleton,
});
