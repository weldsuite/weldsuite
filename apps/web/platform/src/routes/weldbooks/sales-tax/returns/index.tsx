import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/sales-tax/returns/page';
import { SalesTaxReturnsSkeleton } from '@/app/weldbooks/sales-tax/skeletons';

export const Route = createFileRoute('/weldbooks/sales-tax/returns/')({
  component: PageComponent,
  pendingComponent: SalesTaxReturnsSkeleton,
});
