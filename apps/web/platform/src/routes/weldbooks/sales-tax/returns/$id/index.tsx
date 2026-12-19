import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/sales-tax/returns/[id]/page';
import { SalesTaxReturnSkeleton } from '@/app/weldbooks/sales-tax/skeletons';

export const Route = createFileRoute('/weldbooks/sales-tax/returns/$id/')({
  component: PageComponent,
  pendingComponent: SalesTaxReturnSkeleton,
});
