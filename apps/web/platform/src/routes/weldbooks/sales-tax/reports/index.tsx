import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/sales-tax/reports/page';
import { SalesTaxReportsSkeleton } from '@/app/weldbooks/sales-tax/skeletons';

export const Route = createFileRoute('/weldbooks/sales-tax/reports/')({
  component: PageComponent,
  pendingComponent: SalesTaxReportsSkeleton,
});
