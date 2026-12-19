import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/sales-tax/page';
import { SalesTaxOverviewSkeleton } from '@/app/weldbooks/sales-tax/skeletons';

export const Route = createFileRoute('/weldbooks/sales-tax/')({
  component: PageComponent,
  pendingComponent: SalesTaxOverviewSkeleton,
});
