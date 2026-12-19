import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/sales-tax/agencies/page';
import { SalesTaxAgenciesSkeleton } from '@/app/weldbooks/sales-tax/skeletons';

export const Route = createFileRoute('/weldbooks/sales-tax/agencies/')({
  component: PageComponent,
  pendingComponent: SalesTaxAgenciesSkeleton,
});
