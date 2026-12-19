import { createFileRoute } from '@tanstack/react-router';
import CashFlowPage from '@/app/weldbooks/reports/cash-flow/page';
import { ReportCashFlowSkeleton } from '@/app/weldbooks/reports/skeletons';

export const Route = createFileRoute('/weldbooks/reports/cash-flow/')({
  component: CashFlowPage,
  pendingComponent: ReportCashFlowSkeleton,
});
